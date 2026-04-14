// State machine (each "do" step moves to "waiting" state to avoid re-issuing BLE calls):
//   0   = init, needs doConnect
//   1   = connect issued, waiting for 100
//   2   = got 100, need regUuid BE81
//   3   = regUuid BE81 issued, waiting for 107 ch=0
//   4   = got 107 ch=0, need regUuid BE82
//   5   = regUuid BE82 issued, waiting for 107 ch=1
//   6   = got 107 ch=1, need enaCharNotf
//   7   = enaCharNotf issued, waiting for 109/110
//   8   = got 109/110, need send standby
//   10  = ready
//   98  = disconnected, wait for revive
//   99  = halted
var state = 0,
  connectionId = null,
  registered = 0,
  seqNo = 1,
  recording = 0,
  lastRecording = -1,
  pending = 0,
  lastPending = -1,
  mode = 0,
  lastMode = -1,
  cmdQueue = [],
  sending = 0,
  linkDown = 1,
  photoTimer = 0,
  recDuration = 0,
  lastDuration = -1,
  lastConnState = -1;

var modeNames = ["VIDEO", "PHOTO", "HDR VIDEO", "HDR PHOTO"];

var CMD_APPLY = [0x10,0,0,0,0x04,0,0, 0x0f, 0,0x02, 0,0,0,0x80,0,0];
var CMD_STANDBY = [0x07, 0x00, 0x00, 0x00, 0x05, 0x00, 0x00];

var CMD_HIGHLIGHT = [
  0x36,0,0,0, 0x04,0,0, 0x3c, 0,0x02, 0,0,0,0x80,0,0,
  0x08,0xde,0xfc,0xd3, 0xfa,0x05,0x1a,0x1e, 0x63,0x6f,0x6d,0x2e, 0x69,0x6e,0x73,0x74,
  0x61,0x33,0x36,0x30, 0x2e,0x6b,0x65,0x79, 0x54,0x69,0x6d,0x65, 0x2e,0x68,0x69,0x67,
  0x68,0x6c,0x69,0x67, 0x68,0x74
];

var mkStart = function(hdr) {
  return [0x12,0,0,0, 0x04,0,0, 0x04, 0,0x02, 0,0,0,0x80,0,0, 0x08, hdr ? 0x03 : 0x01];
};
var mkStop = function(hdr) {
  return [0x12,0,0,0, 0x04,0,0, 0x05, 0,0x02, 0,0,0,0x80,0,0, 0x10, hdr ? 0x03 : 0x01];
};
var mkPhoto = function() {
  return [0x10,0,0,0, 0x04,0,0, 0x03, 0,0x02, 0,0,0,0x80,0,0];
};

// 2-byte SIG UUIDs (verified experimentally - 16-byte form fails on X4)
var svcUuid = [0x80, 0xbe];
var be81Uuid = [0x81, 0xbe];
var be82Uuid = [0x82, 0xbe];

var bleEventHandler = function(characteristicId, eventId, data) {
  switch (eventId) {
    case 100: // CONNECTED
      linkDown = 0;
      if (!registered) {
        state = 2; // need regUuid BE81
      } else {
        state = 6; // already registered, skip to enable notify
      }
      break;

    case 101: // DISCONNECTED
      linkDown = 1;
      state = 98;
      recording = 0;
      pending = 0;
      cmdQueue = [];
      sending = 0;
      photoTimer = 0;
      // Keep `registered = 1` across disconnects - GATT registration survives
      // auto-reconnect on Suunto. Re-registering already-registered chars crashes BLE stack.
      lastRecording = -1;
      lastDuration = -1;
      lastPending = -1;
      break;

    case 104: // WRITE_DONE
      if (sending) { sendNext(); }
      break;

    case 105: // WRITE_FAILED
      sending = 0;
      cmdQueue = [];
      pending = 0;
      linkDown = 1;
      state = 98;
      break;

    case 107: // UUID_REGISTERED
      if (state == 3 && characteristicId == 0) {
        state = 4; // need regUuid BE82
      } else if (state == 5 && characteristicId == 1) {
        registered = 1;
        state = 6; // need enaCharNotf
      }
      break;

    case 108: // UUID_REGISTERED_FAILED
      state = 99;
      linkDown = 1;
      break;

    case 109: // CONFIG_DONE
      if (state == 7) { state = 8; }
      break;

    case 110: // CONFIG_FAILED - still proceed
      if (state == 7) { state = 8; }
      break;

    case 112: // CONNECT_FAILED
      sending = 0;
      cmdQueue = [];
      state = 98;
      linkDown = 1;
      break;

    case 106: // NOTIFICATION
      if (!data) { break; }
      // Any notification means BLE link is active and notifications are enabled
      // (the camera wouldn't notify otherwise). Safe to mark as ready.
      if (state != 10) {
        state = 10;
        linkDown = 0;
      }
      if (data.length >= 18 && data[7] == 0x10) {
        recording = (data[17] > 0) ? 1 : 0;
        pending = 0;
        // Clear SENDING immediately on camera response
        setText("#pend", "\u00A0");
        lastPending = 0;
      }
      if (data.length >= 20 && data[7] == 0x53 && data[16] == 0x08 && data[18] == 0x10) {
        var f1 = data[17], f2 = data[19];
        if (f2 == 0x64) {
          mode = (f1 == 0x01) ? 3 : 1;
        } else if (f1 == 0x64) {
          mode = (f2 == 0x03) ? 2 : 0;
        }
      }
      break;
  }
};

var doConnect = function() {
  connectionId = appConn.connect(
    enabledZappId,
    bleEventHandler,
    [3, 0x80, 0xbe],
    [2, 0x80, 0xbe]);
};

var enqueueCmd = function(cmd) {
  if (cmdQueue.length > 30) { return; }
  if (cmd.length <= 10) { return; }
  var full = cmd.slice();
  full[10] = seqNo;
  seqNo = (seqNo >= 254) ? 1 : seqNo + 1;
  var i = 0;
  while (i < full.length) {
    var end = (i + 20 <= full.length) ? i + 20 : full.length;
    cmdQueue.push(full.slice(i, end));
    i = end;
  }
};

var canSend = function() {
  return state == 10 && !linkDown && connectionId != null;
};

var startSending = function() {
  if (!sending && cmdQueue.length > 0 && canSend()) {
    sending = 1;
    appConn.writeChar(connectionId, 0, cmdQueue.shift());
  }
};

var sendNext = function() {
  if (cmdQueue.length > 0 && canSend()) {
    appConn.writeChar(connectionId, 0, cmdQueue.shift());
  } else {
    sending = 0;
  }
};

var sendBurst = function(mainCmd) {
  if (!canSend()) { return; }
  cmdQueue = [];
  sending = 0;
  enqueueCmd(CMD_APPLY);
  enqueueCmd(mainCmd);
  pending = 3;
  // Show SENDING immediately (don't wait for next updateUi tick)
  setText("#pend", "SENDING...");
  lastPending = 1;
  startSending();
};

var isVideoMode = function() { return mode == 0 || mode == 2; };
var isHdrVideoMode = function() { return mode == 2; };

var pad2 = function(n) { return n < 10 ? "0" + n : "" + n; };
var formatDur = function(s) {
  var h = Math.floor(s / 3600);
  var m = Math.floor((s % 3600) / 60);
  var sec = s % 60;
  if (h > 0) return h + ":" + pad2(m) + ":" + pad2(sec);
  return pad2(m) + ":" + pad2(sec);
};

var updateUi = function() {
  var connState = canSend() ? 1 : 0;
  if (connState != lastConnState) {
    setStyle("#conn", "color", connState ? "#00FF00" : "#FF3030");
    lastConnState = connState;
  }

  if (photoTimer > 0) {
    setText("#stat", "" + photoTimer);
    return;
  }
  if (photoTimer == -1) {
    photoTimer = 0;
    if (canSend()) {
      sendBurst(mkPhoto());
      setText("#stat", "BUSY"); // pre-paint so "1" doesn't linger
    }
    lastRecording = -1;
  }

  if (recording != lastRecording) {
    if (recording == 1 && isVideoMode()) {
      setText("#stat", "REC");
      setStyle("#ledOn", "visibility", "visible");
      recDuration = -1;
      lastDuration = -2;
    } else if (recording == 1) {
      setText("#stat", "BUSY");
      setStyle("#ledOn", "visibility", "hidden");
      setText("#dur", "\u00A0");
      lastDuration = -1;
    } else {
      setText("#stat", "READY");
      setStyle("#ledOn", "visibility", "hidden");
      setText("#dur", "\u00A0");
      lastDuration = -1;
    }
    lastRecording = recording;
  }

  if (recording == 1 && isVideoMode()) {
    if (recDuration != lastDuration) {
      setText("#dur", formatDur(recDuration >= 0 ? recDuration : 0));
      lastDuration = recDuration;
    }
  }

  if (mode != lastMode) {
    setText("#modeName", modeNames[mode]);
    lastMode = mode;
    lastRecording = -1;
  }

  // Show SENDING while there's an active write OR pending chunks OR pending timeout
  var showPending = (sending || cmdQueue.length > 0 || pending > 0) ? 1 : 0;
  if (showPending != lastPending) {
    setText("#pend", showPending ? "SENDING..." : "\u00A0");
    lastPending = showPending;
  }
};

function evaluate(input, output) {
  updateUi();

  output.con = canSend() ? 1 : 0;

  // State-driven BLE setup. Each "do" step advances to "waiting" state immediately
  // so evaluate doesn't re-issue the same BLE call repeatedly.
  switch (state) {
    case 0:
      state = 1;
      doConnect();
      break;
    case 2:
      state = 3; // advance BEFORE issuing call
      appConn.regUuid(connectionId, 0, svcUuid, be81Uuid);
      break;
    case 4:
      state = 5;
      appConn.regUuid(connectionId, 1, svcUuid, be82Uuid);
      break;
    case 6:
      state = 7;
      appConn.enaCharNotf(connectionId, 1);
      break;
    case 8:
      if (!sending && connectionId != null) {
        sending = 1;
        appConn.writeChar(connectionId, 0, CMD_STANDBY);
        state = 10;
        linkDown = 0;
      }
      break;
    // case 98: no explicit recovery - rely on system auto-reconnect (event 100)
    // and notification-based revive (case 106). doConnect retry crashes BLE stack.
  }

  if (photoTimer > 0) {
    photoTimer = photoTimer - 1;
    if (photoTimer == 0) { photoTimer = -1; }
  }
  if (pending > 0) {
    pending = pending - 1;
  }
  if (recording == 1 && isVideoMode()) {
    recDuration = recDuration + 1;
  }
}

function onLoad(input, output) {
  state = 0;
  connectionId = null;
  registered = 0;
  seqNo = 1;
  recording = 0;
  lastRecording = -1;
  pending = 0;
  lastPending = -1;
  mode = 0;
  lastMode = -1;
  cmdQueue = [];
  sending = 0;
  linkDown = 1;
  photoTimer = 0;
  recDuration = 0;
  lastDuration = -1;
  lastConnState = -1;

  output.con = 0;
  setText("#modeName", "VIDEO");
  setText("#stat", "READY");
  setText("#dur", "\u00A0");
  setText("#pend", "\u00A0");
  setStyle("#ledOn", "visibility", "hidden");
  setStyle("#conn", "color", "#FF3030");
}

function onEvent(input, output, eventId) {
  if (eventId == 1) {
    if (isVideoMode()) {
      if (!recording && canSend()) {
        sendBurst(mkStart(isHdrVideoMode()));
      }
    } else {
      if (canSend()) { photoTimer = 5; }
    }
  } else if (eventId == 3) {
    if (recording && isVideoMode()) {
      if (canSend()) { sendBurst(CMD_HIGHLIGHT); }
    } else if (!recording && photoTimer == 0) {
      mode = (mode + 1) % 4;
      updateUi(); // immediate UI refresh for responsive feel
    }
  } else if (eventId == 2) {
    if (recording && canSend()) {
      sendBurst(mkStop(isHdrVideoMode()));
    } else if (photoTimer > 0 || photoTimer == -1) {
      photoTimer = 0;
      lastRecording = -1;
    }
  }
}

function getUserInterface() {
  return { template: 't' };
}
