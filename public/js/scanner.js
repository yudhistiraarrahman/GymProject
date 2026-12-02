window.RayyScanner = (() => {
  let stream = null;
  let rafId = null;
  let running = false;
  let lastScannedCode = '';
  let lastScannedAt = 0;
  let onScanCallback = null;
  let audioCtx = null;

  function playTone(type) {
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      if (!audioCtx) audioCtx = new Ctx();
      if (audioCtx.state === 'suspended') audioCtx.resume();

      const now = audioCtx.currentTime;
      const playBeep = (freq, startOffset, duration, wave = 'sine') => {
        const osc = audioCtx.createOscillator();
        const gain = audioCtx.createGain();
        osc.type = wave;
        osc.frequency.setValueAtTime(freq, now + startOffset);
        gain.gain.setValueAtTime(0.16, now + startOffset);
        gain.gain.exponentialRampToValueAtTime(0.001, now + startOffset + duration);
        osc.connect(gain);
        gain.connect(audioCtx.destination);
        osc.start(now + startOffset);
        osc.stop(now + startOffset + duration);
      };

      if (type === 'checkin') {
        playBeep(784, 0, 0.11);
        playBeep(1046, 0.11, 0.18);
      } else if (type === 'checkout') {
        playBeep(880, 0, 0.1);
        playBeep(660, 0.11, 0.18);
      } else if (type === 'warning') {
        playBeep(620, 0, 0.14, 'triangle');
        playBeep(620, 0.18, 0.16, 'triangle');
      } else {
        playBeep(240, 0, 0.28, 'sawtooth');
      }
    } catch {
      // ignore audio restriction
    }
  }

  async function listCameras() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return [];
    const devices = await navigator.mediaDevices.enumerateDevices();
    return devices.filter((d) => d.kind === 'videoinput');
  }

  function drawDetectionBox(overlayCanvas, location) {
    if (!overlayCanvas || !location) return;
    const ctx = overlayCanvas.getContext('2d');
    ctx.strokeStyle = '#A3E635';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(location.topLeftCorner.x, location.topLeftCorner.y);
    ctx.lineTo(location.topRightCorner.x, location.topRightCorner.y);
    ctx.lineTo(location.bottomRightCorner.x, location.bottomRightCorner.y);
    ctx.lineTo(location.bottomLeftCorner.x, location.bottomLeftCorner.y);
    ctx.closePath();
    ctx.stroke();
  }

  async function startCamera(videoEl, overlayEl, statusEl, deviceId, onDetect) {
    stopCamera(videoEl, overlayEl, statusEl);
    onScanCallback = onDetect;

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error('Browser tidak mendukung akses kamera atau halaman tidak aman.');
    }

    const constraints = {
      video: deviceId
        ? { deviceId: { exact: deviceId }, width: { ideal: 1280 }, height: { ideal: 720 } }
        : { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } }
    };

    stream = await navigator.mediaDevices.getUserMedia(constraints);
    videoEl.srcObject = stream;
    await videoEl.play();
    running = true;

    const scanCanvas = document.createElement('canvas');
    const scanCtx = scanCanvas.getContext('2d', { willReadFrequently: true });
    if (statusEl) statusEl.textContent = 'Kamera aktif — arahkan QR Code ke lensa';

    const tick = () => {
      if (!running) return;
      if (videoEl.readyState >= videoEl.HAVE_ENOUGH_DATA && videoEl.videoWidth > 0) {
        const w = videoEl.videoWidth;
        const h = videoEl.videoHeight;
        if (scanCanvas.width !== w || scanCanvas.height !== h) {
          scanCanvas.width = w;
          scanCanvas.height = h;
          overlayEl.width = w;
          overlayEl.height = h;
        }
        const octx = overlayEl.getContext('2d');
        octx.clearRect(0, 0, w, h);

        scanCtx.drawImage(videoEl, 0, 0, w, h);
        const imageData = scanCtx.getImageData(0, 0, w, h);

        if (typeof window.jsQR === 'function') {
          const code = window.jsQR(imageData.data, w, h, { inversionAttempts: 'dontInvert' });
          if (code && code.data) {
            drawDetectionBox(overlayEl, code.location);
            const now = Date.now();
            if (code.data !== lastScannedCode || now - lastScannedAt > 3200) {
              lastScannedCode = code.data;
              lastScannedAt = now;
              if (typeof onScanCallback === 'function') {
                onScanCallback(code.data);
              }
            }
          }
        }
      }
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
  }

  function stopCamera(videoEl, overlayEl, statusEl) {
    running = false;
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    if (stream) {
      for (const track of stream.getTracks()) track.stop();
      stream = null;
    }
    if (videoEl) {
      videoEl.pause();
      videoEl.srcObject = null;
    }
    if (overlayEl) {
      const ctx = overlayEl.getContext('2d');
      ctx.clearRect(0, 0, overlayEl.width, overlayEl.height);
    }
    if (statusEl) statusEl.textContent = 'Kamera nonaktif';
  }

  function isRunning() {
    return running;
  }

  return {
    playTone,
    listCameras,
    startCamera,
    stopCamera,
    isRunning
  };
})();
