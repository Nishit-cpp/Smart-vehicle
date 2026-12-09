/* ==========================================================================
   Public Vehicle Scan Page Logic (/v/:vehicle_uuid)
   ========================================================================== */

(function () {
  const { apiRequest, showToast, setButtonLoading } = window.SVQR;

  const parts = window.location.pathname.split('/').filter(Boolean);
  const vehicleUuid = parts[1];

  let vehicleData = null;
  let capturedGps = null;
  let etaInterval = null;
  let activeEtaUntilMs = null;

  // MediaRecorder state
  let mediaRecorder = null;
  let audioChunks = [];
  let recordedVoiceBlob = null;
  let recTimerInterval = null;
  let audioContext = null;
  let vuRaf = null;

  const scanContent = document.getElementById('scanContent');
  const fatalError = document.getElementById('scanFatalError');
  const tabParking = document.getElementById('tabParking');
  const tabEmergency = document.getElementById('tabEmergency');
  const parkingSection = document.getElementById('parkingSection');
  const emergencySection = document.getElementById('emergencySection');

  function getSelectedIssueTag() {
    const checked = document.querySelector('#issueTagList input[name="issue_tag"]:checked');
    return checked ? checked.value : 'Your vehicle requires attention.';
  }

  function updateFallbackLinks() {
    if (!vehicleData) return;
    const tag = getSelectedIssueTag();
    const gpsQuery = capturedGps ? `&gps=${encodeURIComponent(capturedGps)}` : '';

    const callDriverBtn = document.getElementById('callDriverBtn');
    const waBtn = document.getElementById('fallbackWaBtn');
    const smsBtn = document.getElementById('fallbackSmsBtn');

    if (vehicleData.hide_number) {
      callDriverBtn.removeAttribute('href');
      waBtn.removeAttribute('href');
      smsBtn.removeAttribute('href');
    } else if (!vehicleData.driver_phone) {
      callDriverBtn.href = `/api/public/${encodeURIComponent(vehicleUuid)}/dial?mode=tel`;
      waBtn.href = `/api/public/${encodeURIComponent(vehicleUuid)}/dial?mode=wa&tag=${encodeURIComponent(tag)}${gpsQuery}`;
      smsBtn.href = `/api/public/${encodeURIComponent(vehicleUuid)}/dial?mode=sms&tag=${encodeURIComponent(tag)}${gpsQuery}`;
    } else {
      const msg = `VEHICLE ALERT [${vehicleData.plate_number}]: ${tag}${
        capturedGps ? ` Location: https://maps.google.com/?q=${capturedGps}` : ''
      }`;
      const digits = vehicleData.driver_phone.replace(/\D/g, '');
      callDriverBtn.href = `tel:${vehicleData.driver_phone}`;
      waBtn.href = `https://wa.me/${digits}?text=${encodeURIComponent(msg)}`;
      smsBtn.href = `sms:${vehicleData.driver_phone}?body=${encodeURIComponent(msg)}`;
    }

    // Family ICE links
    const famDigits = (vehicleData.family_phone || '').replace(/\D/g, '');
    const iceMsg = `EMERGENCY / ACCIDENT ALERT for ${vehicleData.plate_number} (${vehicleData.vehicle_model}). Bystander triggered an ICE notification.${
      capturedGps ? ` Live GPS: https://maps.google.com/?q=${capturedGps}` : ''
    }`;
    document.getElementById('callFamilyBtn').href = `tel:${vehicleData.family_phone}`;
    document.getElementById('waFamilyBtn').href = `https://wa.me/${famDigits}?text=${encodeURIComponent(iceMsg)}`;
    document.getElementById('smsFamilyBtn').href = `sms:${vehicleData.family_phone}?body=${encodeURIComponent(iceMsg)}`;
  }

  function renderVehicleState() {
    const v = vehicleData;
    document.title = `${v.plate_number} — Vehicle QR Dispatch`;
    document.getElementById('scanHeaderSlug').textContent = `TAG // ${v.vehicle_uuid}`;
    document.getElementById('vehicleTypeLabel').textContent = v.vehicle_type.toUpperCase();
    document.getElementById('vehiclePlateDisplay').textContent = v.plate_number;
    document.getElementById('vehicleModelDisplay').textContent = v.vehicle_model;
    document.getElementById('privacyStatusLabel').textContent = v.hide_number
      ? 'PRIVACY SHIELD ACTIVE'
      : `DRIVER: ${v.driver_phone_display}`;
    document.getElementById('ownerVaultLink').href = `/v/${encodeURIComponent(v.vehicle_uuid)}/vault`;

    // Medical Card
    document.getElementById('medBloodGroup').textContent = v.blood_group || 'N/A';
    document.getElementById('medPlateRef').textContent = v.plate_number;
    document.getElementById('medAllergies').textContent = v.allergies || 'None reported';
    document.getElementById('medNotes').textContent = v.medical_notes || 'No medical notes recorded.';

    // Stolen & Paused banners
    document.getElementById('stolenBanner').style.display = v.is_stolen ? 'flex' : 'none';
    const paused = !v.is_active && !v.is_stolen;
    document.getElementById('pausedBanner').style.display = paused ? 'block' : 'none';
    document.getElementById('directCallPanel').style.display = paused ? 'none' : 'block';
    document.getElementById('anonymousAlertForm').style.display = paused ? 'none' : 'block';

    const directCallPanel = document.getElementById('directCallPanel');
    const callDriverBtn = document.getElementById('callDriverBtn');
    const waBtn = document.getElementById('fallbackWaBtn');
    const smsBtn = document.getElementById('fallbackSmsBtn');
    const panelLabels = directCallPanel.querySelectorAll('.label-caps');
    const fallbackButtons = smsBtn.parentElement;
    let privacyNotice = document.getElementById('privacyShieldNotice');
    if (!privacyNotice) {
      privacyNotice = document.createElement('div');
      privacyNotice.id = 'privacyShieldNotice';
      privacyNotice.setAttribute('role', 'status');
      privacyNotice.textContent =
        'Privacy Shield Active — Direct number hidden. Send an Anonymous Voice Drop or Photo Alert below';
      privacyNotice.style.cssText =
        'padding:var(--s-2);border:1px solid var(--accent-amber);border-radius:var(--radius-card);background:var(--accent-amber-soft);color:var(--ink-charcoal);font-weight:600;line-height:1.5;';
      directCallPanel.appendChild(privacyNotice);
    }

    const privacyEnabled = Boolean(v.hide_number);
    callDriverBtn.style.display = privacyEnabled ? 'none' : '';
    waBtn.style.display = privacyEnabled ? 'none' : '';
    smsBtn.style.display = privacyEnabled ? 'none' : '';
    panelLabels.forEach((label) => {
      label.style.display = privacyEnabled ? 'none' : '';
    });
    fallbackButtons.style.display = privacyEnabled ? 'none' : '';
    privacyNotice.style.display = privacyEnabled ? 'block' : 'none';

    updateFallbackLinks();
  }

  // --- Live ETA Countdown ---
  function applyEtaPayload(eta) {
    const banner = document.getElementById('etaBanner');
    const clock = document.getElementById('etaClock');
    const headline = document.getElementById('etaHeadline');

    if (eta && eta.owner_eta_until) {
      const targetMs = Date.parse(eta.owner_eta_until);
      if (!Number.isNaN(targetMs) && targetMs > Date.now()) {
        activeEtaUntilMs = targetMs;
        headline.textContent = `COMING IN ${eta.eta_minutes || ''} MINS`;
        banner.style.display = 'flex';
        tickEtaClock();
        if (!etaInterval) {
          etaInterval = setInterval(tickEtaClock, 1000);
        }
        return;
      }
    }

    activeEtaUntilMs = null;
    banner.style.display = 'none';
    if (etaInterval) {
      clearInterval(etaInterval);
      etaInterval = null;
    }
    clock.textContent = '00:00';
  }

  function tickEtaClock() {
    if (!activeEtaUntilMs) return;
    const remainingSec = Math.max(0, Math.floor((activeEtaUntilMs - Date.now()) / 1000));
    const mins = String(Math.floor(remainingSec / 60)).padStart(2, '0');
    const secs = String(remainingSec % 60).padStart(2, '0');
    const clock = document.getElementById('etaClock');
    clock.textContent = `${mins}:${secs}`;
    clock.classList.remove('is-ticking');
    void clock.offsetWidth;
    clock.classList.add('is-ticking');

    if (remainingSec <= 0) {
      document.getElementById('etaHeadline').textContent = 'OWNER SHOULD BE ARRIVING NOW';
      clearInterval(etaInterval);
      etaInterval = null;
    }
  }

  function startLiveStream() {
    if (window.EventSource) {
      const es = new EventSource(`/api/public/${encodeURIComponent(vehicleUuid)}/eta-stream`);
      es.addEventListener('eta', (ev) => {
        try {
          const payload = JSON.parse(ev.data);
          applyEtaPayload(payload);
          showToast('Owner responded with live arrival ETA.', 'success');
        } catch {
          // Ignore malformed SSE
        }
      });
      es.addEventListener('status', (ev) => {
        try {
          const st = JSON.parse(ev.data);
          if (vehicleData) {
            vehicleData.is_active = st.is_active;
            vehicleData.is_stolen = st.is_stolen;
            vehicleData.hide_number = st.hide_number;
            renderVehicleState();
          }
        } catch {
          // Ignore
        }
      });
    }

    // Polling backup every 6s
    setInterval(async () => {
      try {
        const res = await apiRequest(`/api/public/${encodeURIComponent(vehicleUuid)}/eta`);
        applyEtaPayload(res);
      } catch {
        // Ignore transient poll errors
      }
    }, 6000);
  }

  // --- GPS Odometer Lock-On ---
  function typeRollGps(coordsText) {
    const el = document.getElementById('gpsStatusReadout');
    const target = `GPS LOCKED: ${coordsText}`;
    let idx = 0;
    el.style.color = 'var(--accent-teal)';
    el.style.fontWeight = '700';
    const timer = setInterval(() => {
      idx += 2;
      el.textContent = target.slice(0, idx);
      if (idx >= target.length) {
        el.textContent = target;
        clearInterval(timer);
      }
    }, 24);
  }

  function requestGpsLock(silent = false) {
    if (!navigator.geolocation) {
      if (!silent) showToast('Geolocation not supported on this device.', 'amber');
      return;
    }
    const readout = document.getElementById('gpsStatusReadout');
    if (!silent) readout.textContent = 'GPS: ACQUIRING SATELLITE FIX...';

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lat = pos.coords.latitude.toFixed(6);
        const lng = pos.coords.longitude.toFixed(6);
        capturedGps = `${lat},${lng}`;
        typeRollGps(capturedGps);
        updateFallbackLinks();
        if (!silent) showToast('Live GPS coordinates locked.', 'success');
      },
      () => {
        if (!silent) {
          readout.textContent = 'GPS: PERMISSION DENIED';
          showToast('Location permission declined. Alerts will still send without GPS.', 'amber');
        }
      },
      { enableHighAccuracy: true, timeout: 7000 }
    );
  }

  // --- Tabs ---
  function switchScanTab(mode) {
    const isParking = mode === 'parking';
    tabParking.classList.toggle('is-active', isParking);
    tabEmergency.classList.toggle('is-active', !isParking);
    parkingSection.style.display = isParking ? 'flex' : 'none';
    emergencySection.style.display = isParking ? 'none' : 'flex';
    if (!isParking && !capturedGps) {
      requestGpsLock(true);
    }
  }

  tabParking.addEventListener('click', () => switchScanTab('parking'));
  tabEmergency.addEventListener('click', () => switchScanTab('emergency'));

  // Quick issue tags
  document.querySelectorAll('#issueTagList input[name="issue_tag"]').forEach((radio) => {
    radio.addEventListener('change', () => {
      document.querySelectorAll('#issueTagList .issue-pill').forEach((p) => p.classList.remove('is-selected'));
      radio.closest('.issue-pill').classList.add('is-selected');
      updateFallbackLinks();
    });
  });

  // Photo Capture Preview
  const photoInput = document.getElementById('photoCaptureInput');
  const photoPreviewWrap = document.getElementById('photoPreviewWrap');
  const photoPreviewImg = document.getElementById('photoPreviewImg');
  const clearPhotoBtn = document.getElementById('clearPhotoBtn');

  photoInput.addEventListener('change', () => {
    const file = photoInput.files && photoInput.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      photoPreviewImg.src = ev.target.result;
      photoPreviewWrap.style.display = 'block';
      clearPhotoBtn.style.display = 'inline-flex';
    };
    reader.readAsDataURL(file);
  });

  clearPhotoBtn.addEventListener('click', () => {
    photoInput.value = '';
    photoPreviewWrap.style.display = 'none';
    clearPhotoBtn.style.display = 'none';
  });

  // --- 15-Second Cassette-Deck Voice Drop ---
  const startRecBtn = document.getElementById('startRecordBtn');
  const stopRecBtn = document.getElementById('stopRecordBtn');
  const discardVoiceBtn = document.getElementById('discardVoiceBtn');
  const voicePlayback = document.getElementById('voicePlayback');
  const voiceStatusText = document.getElementById('voiceStatusText');
  const voiceTimerText = document.getElementById('voiceTimerText');
  const recLed = document.getElementById('recLed');
  const vuFill = document.getElementById('vuFill');
  const micFallbackHint = document.getElementById('micFallbackHint');

  function stopVoiceHardware(stream) {
    if (recTimerInterval) {
      clearInterval(recTimerInterval);
      recTimerInterval = null;
    }
    if (vuRaf) {
      cancelAnimationFrame(vuRaf);
      vuRaf = null;
    }
    if (audioContext) {
      audioContext.close().catch(() => {});
      audioContext = null;
    }
    if (stream) {
      stream.getTracks().forEach((t) => t.stop());
    }
    vuFill.style.width = '0%';
    recLed.className = 'led led-off';
  }

  startRecBtn.addEventListener('click', async () => {
    if (!navigator.mediaDevices || !window.MediaRecorder) {
      micFallbackHint.style.display = 'block';
      showToast('Voice recording unsupported in this browser. Use text note below.', 'amber');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      audioChunks = [];
      recordedVoiceBlob = null;
      voicePlayback.style.display = 'none';
      discardVoiceBtn.style.display = 'none';

      mediaRecorder = new MediaRecorder(stream);
      mediaRecorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) audioChunks.push(e.data);
      };
      mediaRecorder.onstop = () => {
        stopVoiceHardware(stream);
        recordedVoiceBlob = new Blob(audioChunks, { type: mediaRecorder.mimeType || 'audio/webm' });
        voicePlayback.src = URL.createObjectURL(recordedVoiceBlob);
        voicePlayback.style.display = 'block';
        discardVoiceBtn.style.display = 'inline-flex';
        startRecBtn.style.display = 'inline-flex';
        stopRecBtn.style.display = 'none';
        voiceStatusText.textContent = 'CLIP RECORDED // READY TO SEND';
      };

      // Real-time VU meter
      try {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        audioContext = new AudioCtx();
        const src = audioContext.createMediaStreamSource(stream);
        const analyser = audioContext.createAnalyser();
        analyser.fftSize = 64;
        src.connect(analyser);
        const dataArray = new Uint8Array(analyser.frequencyBinCount);
        const drawVu = () => {
          analyser.getByteFrequencyData(dataArray);
          const avg = dataArray.reduce((a, b) => a + b, 0) / dataArray.length;
          vuFill.style.width = `${Math.min(100, Math.round((avg / 128) * 100))}%`;
          vuRaf = requestAnimationFrame(drawVu);
        };
        drawVu();
      } catch {
        // VU meter optional
      }

      mediaRecorder.start();
      recLed.className = 'led led-red';
      voiceStatusText.textContent = 'RECORDING ANONYMOUS DROP...';
      startRecBtn.style.display = 'none';
      stopRecBtn.style.display = 'inline-flex';

      let secsLeft = 15;
      voiceTimerText.textContent = '00:15';
      recTimerInterval = setInterval(() => {
        secsLeft -= 1;
        voiceTimerText.textContent = `00:${String(Math.max(0, secsLeft)).padStart(2, '0')}`;
        if (secsLeft <= 0 && mediaRecorder && mediaRecorder.state === 'recording') {
          mediaRecorder.stop();
        }
      }, 1000);
    } catch {
      micFallbackHint.style.display = 'block';
      showToast('Microphone permission denied. Type a quick text note instead.', 'amber');
    }
  });

  stopRecBtn.addEventListener('click', () => {
    if (mediaRecorder && mediaRecorder.state === 'recording') {
      mediaRecorder.stop();
    }
  });

  discardVoiceBtn.addEventListener('click', () => {
    recordedVoiceBlob = null;
    voicePlayback.src = '';
    voicePlayback.style.display = 'none';
    discardVoiceBtn.style.display = 'none';
    voiceTimerText.textContent = '00:15';
    voiceStatusText.textContent = 'TAPE READY // MAX 15s';
  });

  // Submit Anonymous Alert
  document.getElementById('anonymousAlertForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = document.getElementById('sendAnonAlertBtn');
    const successBox = document.getElementById('anonSuccessBox');
    successBox.classList.remove('is-visible');

    const fd = new FormData();
    fd.append('issue_tag', getSelectedIssueTag());
    fd.append('message_text', document.getElementById('anonTextNote').value.trim());
    if (capturedGps) fd.append('gps_coordinates', capturedGps);
    if (photoInput.files && photoInput.files[0]) {
      fd.append('photo', photoInput.files[0]);
    }
    if (recordedVoiceBlob) {
      fd.append('voice', recordedVoiceBlob, 'voice-drop.webm');
    }

    setButtonLoading(btn, true, 'TRANSMITTING DISPATCH...');
    try {
      await apiRequest(`/api/public/${encodeURIComponent(vehicleUuid)}/alerts`, {
        method: 'POST',
        body: fd
      });
      successBox.textContent =
        'Alert dispatched privately to owner inbox. Keep this tab open to see live arrival ETA.';
      successBox.classList.add('is-visible');
      document.getElementById('anonTextNote').value = '';
      clearPhotoBtn.click();
      discardVoiceBtn.click();
      showToast('Anonymous alert delivered to owner.', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setButtonLoading(btn, false);
    }
  });

  // Stolen sighting quick alert
  document.getElementById('reportStolenSightingBtn').addEventListener('click', async () => {
    const btn = document.getElementById('reportStolenSightingBtn');
    setButtonLoading(btn, true, 'SENDING...');
    try {
      const fd = new FormData();
      fd.append('issue_tag', 'STOLEN VEHICLE SIGHTING — Spotted via QR Scan');
      fd.append('message_text', 'Bystander spotted this flagged vehicle and triggered a theft sighting alert.');
      if (capturedGps) fd.append('gps_coordinates', capturedGps);
      await apiRequest(`/api/public/${encodeURIComponent(vehicleUuid)}/alerts`, {
        method: 'POST',
        body: fd
      });
      showToast('Stolen vehicle sighting sent to owner!', 'error');
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setButtonLoading(btn, false);
    }
  });

  // Medical Drawer Toggle
  const medicalDrawer = document.getElementById('medicalDrawer');
  const toggleMedicalBtn = document.getElementById('toggleMedicalDrawerBtn');
  toggleMedicalBtn.addEventListener('click', () => {
    const open = medicalDrawer.classList.toggle('is-open');
    toggleMedicalBtn.textContent = open ? 'Hide' : 'Show';
  });

  // Log Helpline & ICE clicks
  document.querySelectorAll('[data-helpline]').forEach((el) => {
    el.addEventListener('click', () => {
      fetch(`/api/public/${encodeURIComponent(vehicleUuid)}/log`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ alert_type: 'Helpline', gps_coordinates: capturedGps }),
        keepalive: true
      }).catch(() => {});
    });
  });

  document.getElementById('captureGpsBtn').addEventListener('click', () => requestGpsLock(false));

  // Init
  async function init() {
    try {
      const data = await apiRequest(`/api/public/${encodeURIComponent(vehicleUuid)}?log=1`);
      vehicleData = data.vehicle;
      scanContent.style.display = 'flex';
      renderVehicleState();
      applyEtaPayload(data.eta);
      startLiveStream();
      requestGpsLock(true);
    } catch (err) {
      fatalError.textContent = err.message || 'Vehicle QR code not recognized.';
      fatalError.classList.add('is-visible');
    }
  }

  init();
})();
