/* ==========================================================================
   Owner Dashboard Logic (/dashboard)
   ========================================================================== */

(function () {
  const { apiRequest, showToast, escapeHtml, formatUtcTimestamp, setButtonLoading } = window.SVQR;

  let vehicles = [];
  let alerts = [];
  let scanLogs = [];
  let activeVaultVehicle = null;
  let hasAnimatedCards = false;
  let knownAlertIds = null;
  let audioArmed = false;
  let audioContext = null;
  let alarmActive = false;
  let alarmOscillators = [];
  let alarmSweepTimer = null;

  const vehicleListEl = document.getElementById('vehicleListContainer');
  const alertInboxEl = document.getElementById('alertInboxContainer');
  const scanTickerEl = document.getElementById('scanTickerContainer');
  const audioAlarmToggleBtn = document.getElementById('audioAlarmToggleBtn');
  const silenceAlarmBtn = document.getElementById('silenceAlarmBtn');
  const enablePushBtn = document.getElementById('enablePushBtn');

  const addModal = document.getElementById('addVehicleModal');
  const vaultModal = document.getElementById('vaultModal');
  const photoModal = document.getElementById('photoModal');

  async function init() {
    try {
      const me = await apiRequest('/api/auth/me');
      document.getElementById('ownerNameText').textContent = me.user.full_name;
      await refreshAll();
      setInterval(refreshLiveFeeds, 8000);
    } catch {
      window.location.href = '/';
    }
  }

  async function refreshAll() {
    await Promise.all([loadVehicles(), loadAlerts(), loadLogs()]);
    updateStats();
  }

  async function refreshLiveFeeds() {
    try {
      await Promise.all([loadAlerts(), loadLogs()]);
      updateStats();
    } catch {
      // Quietly retry next cycle
    }
  }

  function updateStats() {
    document.getElementById('statFleet').textContent = String(vehicles.length);
    document.getElementById('statActive').textContent = String(vehicles.filter((v) => v.is_active).length);
    document.getElementById('statAlerts').textContent = String(alerts.length);
    document.getElementById('statStolen').textContent = String(vehicles.filter((v) => v.is_stolen).length);
  }

  async function loadVehicles() {
    const data = await apiRequest('/api/vehicles');
    vehicles = data.vehicles || [];
    renderVehicles();
    // Fetch QR data URLs asynchronously for each vehicle card
    for (const v of vehicles) {
      loadQrThumbnail(v.vehicle_uuid);
    }
  }

  async function loadQrThumbnail(uuid) {
    try {
      const qr = await apiRequest(`/api/vehicles/${encodeURIComponent(uuid)}/qr`);
      const img = document.getElementById(`qr-img-${uuid}`);
      if (img) {
        img.src = qr.data_url;
      }
    } catch {
      // Ignore thumbnail failure
    }
  }

  function renderVehicles() {
    if (vehicles.length === 0) {
      vehicleListEl.innerHTML = `
        <div class="empty-state">
          <h3>Zero Vehicles Registered</h3>
          <p>Register your first car, bike, or scooter to generate a dedicated windshield QR decal and activate live dispatch alerts.</p>
          <button type="button" class="btn btn-primary" id="emptyRegisterBtn">Register First Vehicle</button>
        </div>
      `;
      const btn = document.getElementById('emptyRegisterBtn');
      if (btn) btn.addEventListener('click', openAddModal);
      return;
    }

    vehicleListEl.innerHTML = `<div class="vehicle-grid">${vehicles.map(renderVehicleCard).join('')}</div>`;

    // Bind rocker switches and action buttons
    for (const v of vehicles) {
      bindRocker(v.vehicle_uuid, 'is_active');
      bindRocker(v.vehicle_uuid, 'hide_number');
      bindRocker(v.vehicle_uuid, 'is_stolen');

      const vaultBtn = document.getElementById(`btn-vault-${v.vehicle_uuid}`);
      if (vaultBtn) vaultBtn.addEventListener('click', () => openVaultModal(v));

      const delBtn = document.getElementById(`btn-del-${v.vehicle_uuid}`);
      if (delBtn) delBtn.addEventListener('click', () => handleDeleteVehicle(v));
    }

    if (!hasAnimatedCards && window.gsap) {
      hasAnimatedCards = true;
      gsap.from('.vehicle-card', {
        y: 18,
        opacity: 0,
        duration: 0.42,
        stagger: 0.08,
        ease: 'power3.out',
        clearProps: 'transform,opacity'
      });
    }
  }

  function renderVehicleCard(v) {
    const statusLed = v.is_stolen ? 'led-red' : v.is_active ? 'led-teal' : 'led-off';
    const statusLabel = v.is_stolen ? 'STOLEN MODE' : v.is_active ? 'ALERTS ACTIVE' : 'PAUSED';
    const statusClass = v.is_stolen ? 'is-red' : v.is_active ? 'is-teal' : '';

    return `
      <article class="vehicle-card ${v.is_stolen ? 'is-stolen' : ''}">
        <span class="rivet-tl"></span><span class="rivet-tr"></span>
        <span class="rivet-bl"></span><span class="rivet-br"></span>

        <div class="vehicle-card-top">
          <div style="display:flex; flex-direction:column; gap:6px;">
            <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
              <span class="plate-stamp">${escapeHtml(v.plate_number)}</span>
              <span class="status-badge ${statusClass}">
                <span class="led ${statusLed}"></span>
                ${statusLabel}
              </span>
            </div>
            <strong>${escapeHtml(v.vehicle_model)}</strong>
            <div class="vehicle-meta-row">
              <span>${escapeHtml(v.vehicle_type)}</span>
              <span>|</span>
              <span>SLUG: ${escapeHtml(v.vehicle_uuid)}</span>
              <span>|</span>
              <span>DOCS: ${v.vault_count || 0}</span>
            </div>
            <div class="vehicle-meta-row">
              <span>DRIVER: ${escapeHtml(v.driver_phone)}</span>
              <span>|</span>
              <span>BLOOD: ${escapeHtml(v.blood_group || 'N/A')}</span>
            </div>
          </div>

          <div class="vehicle-qr-thumb">
            <img id="qr-img-${escapeHtml(v.vehicle_uuid)}" alt="QR for ${escapeHtml(v.plate_number)}" src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==">
          </div>
        </div>

        <hr class="ticket-divider" style="margin:4px 0;">

        <div class="rocker-stack">
          ${renderRockerHtml(v.vehicle_uuid, 'is_active', 'Parking Alerts', v.is_active ? 'Receiving bystander scans' : 'Paused while parked safely', v.is_active, '')}
          ${renderRockerHtml(v.vehicle_uuid, 'hide_number', 'Privacy Shield', v.hide_number ? 'Raw phone hidden (tel: active)' : 'Number visible on scan page', v.hide_number, 'is-amber')}
          ${renderRockerHtml(v.vehicle_uuid, 'is_stolen', 'Stolen / Missing Mode', v.is_stolen ? 'High-visibility theft alert LIVE' : 'Normal security posture', v.is_stolen, 'is-danger')}
        </div>

        <div class="vehicle-actions">
          <a href="/print/${encodeURIComponent(v.vehicle_uuid)}" target="_blank" class="btn btn-sm btn-primary">
            Print QR Sticker
          </a>
          <a href="/api/vehicles/${encodeURIComponent(v.vehicle_uuid)}/qr?format=png" class="btn btn-sm">
            Download PNG
          </a>
          <button type="button" class="btn btn-sm btn-teal" id="btn-vault-${escapeHtml(v.vehicle_uuid)}">
            Glovebox &amp; PIN
          </button>
          <a href="/v/${encodeURIComponent(v.vehicle_uuid)}" target="_blank" class="btn btn-sm btn-dark">
            Open Scan Page
          </a>
        </div>
        <button type="button" class="btn btn-sm" id="btn-del-${escapeHtml(v.vehicle_uuid)}" style="color:var(--accent-red); border-color:var(--accent-red);">
          Remove Vehicle Record
        </button>
      </article>
    `;
  }

  function renderRockerHtml(uuid, field, title, sub, checked, toneClass) {
    const id = `chk-${field}-${uuid}`;
    return `
      <div class="rocker-row">
        <div class="rocker-meta">
          <span class="rocker-title">${title}</span>
          <span class="rocker-sub">${sub}</span>
        </div>
        <label class="rocker-switch ${toneClass} ${checked ? 'is-on' : ''}" for="${id}">
          <input type="checkbox" id="${id}" ${checked ? 'checked' : ''}>
          <span class="rocker-thumb">${checked ? 'ON' : 'OFF'}</span>
        </label>
      </div>
    `;
  }

  function bindRocker(uuid, field) {
    const input = document.getElementById(`chk-${field}-${uuid}`);
    if (!input) return;
    input.addEventListener('change', async () => {
      const nextVal = input.checked;
      input.disabled = true;
      try {
        await apiRequest(`/api/vehicles/${encodeURIComponent(uuid)}`, {
          method: 'PATCH',
          body: { [field]: nextVal }
        });
        showToast(`Updated ${field.replace('_', ' ')} for ${uuid}.`, nextVal && field === 'is_stolen' ? 'error' : 'success');
        await loadVehicles();
        updateStats();
      } catch (err) {
        input.checked = !nextVal;
        showToast(err.message, 'error');
      } finally {
        input.disabled = false;
      }
    });
  }

  async function handleDeleteVehicle(vehicle) {
    const confirmed = window.confirm(
      `Remove vehicle ${vehicle.plate_number} (${vehicle.vehicle_uuid})? This deletes its QR slug, logs, and glovebox files.`
    );
    if (!confirmed) return;
    try {
      await apiRequest(`/api/vehicles/${encodeURIComponent(vehicle.vehicle_uuid)}`, {
        method: 'DELETE'
      });
      showToast(`Removed ${vehicle.plate_number}.`, 'amber');
      await refreshAll();
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  // --- Alert Inbox ---
  async function loadAlerts() {
    const data = await apiRequest('/api/alerts');
    const nextAlerts = data.alerts || [];
    const hasNewAlert = knownAlertIds !== null && nextAlerts.some((alert) => !knownAlertIds.has(alert.alert_id));
    alerts = nextAlerts;
    knownAlertIds = new Set(alerts.map((alert) => alert.alert_id));
    renderAlerts();
    if (hasNewAlert && audioArmed) startAlarm();
  }

  function stopAlarm() {
    alarmActive = false;
    silenceAlarmBtn.hidden = true;
    if (alarmSweepTimer) {
      clearInterval(alarmSweepTimer);
      alarmSweepTimer = null;
    }
    for (const oscillator of alarmOscillators) {
      try {
        oscillator.stop();
      } catch (err) {
        if (oscillator.context.state !== 'closed') console.error('[Audio Alarm] Failed to stop oscillator:', err);
      }
    }
    alarmOscillators = [];
  }

  async function startAlarm() {
    if (!audioArmed || alarmActive) return;
    alarmActive = true;
    silenceAlarmBtn.hidden = false;

    try {
      if (!audioContext || audioContext.state === 'closed') {
        const AudioContextConstructor = window.AudioContext || window.webkitAudioContext;
        if (!AudioContextConstructor) throw new Error('Web Audio is not supported by this browser.');
        audioContext = new AudioContextConstructor();
      }
      await audioContext.resume();
      if (!audioArmed || !alarmActive) return;

      const masterGain = audioContext.createGain();
      masterGain.gain.value = 0.35;
      masterGain.connect(audioContext.destination);

      alarmOscillators = [audioContext.createOscillator(), audioContext.createOscillator()];
      alarmOscillators[0].type = 'square';
      alarmOscillators[1].type = 'sawtooth';
      alarmOscillators[0].frequency.value = 720;
      alarmOscillators[1].frequency.value = 360;

      const buzzerGain = audioContext.createGain();
      const undertoneGain = audioContext.createGain();
      buzzerGain.gain.value = 0.72;
      undertoneGain.gain.value = 0.2;
      alarmOscillators[0].connect(buzzerGain).connect(masterGain);
      alarmOscillators[1].connect(undertoneGain).connect(masterGain);
      alarmOscillators.forEach((oscillator) => oscillator.start());

      let highTone = false;
      alarmSweepTimer = setInterval(() => {
        if (!audioContext || audioContext.state === 'closed') return;
        highTone = !highTone;
        const now = audioContext.currentTime;
        alarmOscillators[0].frequency.setTargetAtTime(highTone ? 980 : 720, now, 0.035);
        alarmOscillators[1].frequency.setTargetAtTime(highTone ? 490 : 360, now, 0.035);
      }, 450);
    } catch (err) {
      stopAlarm();
      console.error('[Audio Alarm] Unable to play alarm:', err);
      showToast(err.message || 'Unable to play the audio alarm.', 'error');
    }
  }

  audioAlarmToggleBtn.addEventListener('click', async () => {
    if (audioArmed) {
      audioArmed = false;
      audioAlarmToggleBtn.textContent = 'Arm Audio Alarm';
      audioAlarmToggleBtn.setAttribute('aria-pressed', 'false');
      stopAlarm();
      return;
    }

    try {
      const AudioContextConstructor = window.AudioContext || window.webkitAudioContext;
      if (!AudioContextConstructor) throw new Error('Web Audio is not supported by this browser.');
      if (!audioContext || audioContext.state === 'closed') audioContext = new AudioContextConstructor();
      await audioContext.resume();
      audioArmed = true;
      audioAlarmToggleBtn.textContent = 'Disarm Audio Alarm';
      audioAlarmToggleBtn.setAttribute('aria-pressed', 'true');
      showToast('Audio alarm armed for new alerts.', 'success');
    } catch (err) {
      console.error('[Audio Alarm] Unable to arm audio:', err);
      showToast(err.message || 'Unable to arm the audio alarm.', 'error');
    }
  });

  silenceAlarmBtn.addEventListener('click', stopAlarm);

  function decodeVapidPublicKey(encodedKey) {
    const padding = '='.repeat((4 - (encodedKey.length % 4)) % 4);
    const base64 = (encodedKey + padding).replace(/-/g, '+').replace(/_/g, '/');
    const raw = window.atob(base64);
    return Uint8Array.from(raw, (char) => char.charCodeAt(0));
  }

  enablePushBtn.addEventListener('click', async () => {
    if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
      showToast('Browser push notifications are not supported here.', 'error');
      return;
    }

    setButtonLoading(enablePushBtn, true, 'ENABLING...');
    try {
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') throw new Error('Notification permission was not granted.');

      const keyResponse = await apiRequest('/api/push/vapid-public-key');
      const registration = await navigator.serviceWorker.register('/sw.js');
      let subscription = await registration.pushManager.getSubscription();
      if (!subscription) {
        subscription = await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: decodeVapidPublicKey(keyResponse.public_key)
        });
      }

      await apiRequest('/api/push/subscribe', {
        method: 'POST',
        body: subscription.toJSON()
      });
      enablePushBtn.textContent = 'Push Alerts Enabled';
      enablePushBtn.disabled = true;
      showToast('Phone/browser push alerts enabled.', 'success');
    } catch (err) {
      showToast(err.message || 'Unable to enable push alerts.', 'error');
      setButtonLoading(enablePushBtn, false);
    }
  });

  function renderAlerts() {
    if (alerts.length === 0) {
      alertInboxEl.innerHTML = `
        <div class="empty-state" style="padding:var(--s-3);">
          <h3>Inbox Clear</h3>
          <p>Zero active parking alerts, photo proofs, or anonymous voice drops in the last 24 hours.</p>
        </div>
      `;
      return;
    }

    alertInboxEl.innerHTML = alerts
      .map((a) => {
        const etaActive = a.owner_eta_until && Date.parse(a.owner_eta_until) > Date.now();
        const gpsLink = a.gps_coordinates
          ? `<a href="https://maps.google.com/?q=${encodeURIComponent(a.gps_coordinates)}" target="_blank" rel="noopener" class="mono" style="font-size:0.75rem; color:var(--accent-teal); font-weight:700;">GPS PIN: ${escapeHtml(a.gps_coordinates)}</a>`
          : '';

        const photoBlock = a.photo_path
          ? `<img class="alert-photo-thumb" src="${escapeHtml(a.photo_path)}" alt="Bystander photo proof" data-full-src="${escapeHtml(a.photo_path)}">`
          : '';

        const voiceBlock = a.voice_path
          ? `
            <div style="background:var(--bg-putty); border:1.5px solid var(--ink-charcoal); padding:8px;">
              <div class="label-caps" style="margin-bottom:4px;">Anonymous Voice Drop</div>
              <audio controls preload="metadata" src="${escapeHtml(a.voice_path)}" style="width:100%; height:36px;"></audio>
            </div>
          `
          : '';

        const etaBadge = etaActive
          ? `<span class="status-badge is-teal"><span class="led led-teal"></span> ETA SENT: ${a.eta_minutes} MINS</span>`
          : '';

        return `
          <article class="alert-ticket">
            <div class="alert-ticket-head">
              <span class="plate-stamp" style="font-size:0.78rem; padding:2px 8px;">${escapeHtml(a.plate_number)}</span>
              <span class="label-caps">${escapeHtml(formatUtcTimestamp(a.created_at))}</span>
            </div>
            <div class="status-badge is-amber" style="align-self:flex-start;">${escapeHtml(a.issue_tag)}</div>
            ${a.message_text ? `<p style="margin:0; font-size:0.88rem;">${escapeHtml(a.message_text)}</p>` : ''}
            ${gpsLink}
            ${photoBlock}
            ${voiceBlock}
            ${etaBadge}
            <div class="eta-button-group">
              <button type="button" class="btn btn-sm btn-teal eta-btn" data-alert-id="${a.alert_id}" data-mins="2">2 Mins</button>
              <button type="button" class="btn btn-sm btn-teal eta-btn" data-alert-id="${a.alert_id}" data-mins="5">5 Mins</button>
              <button type="button" class="btn btn-sm btn-teal eta-btn" data-alert-id="${a.alert_id}" data-mins="10">10 Mins</button>
            </div>
          </article>
        `;
      })
      .join('');

    alertInboxEl.querySelectorAll('.eta-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        stopAlarm();
        const alertId = btn.dataset.alertId;
        const mins = Number(btn.dataset.mins);
        setButtonLoading(btn, true, '...');
        try {
          await apiRequest(`/api/alerts/${alertId}/eta`, {
            method: 'POST',
            body: { eta_minutes: mins }
          });
          showToast(`Broadcasted "Coming in ${mins} mins" to scanner screen.`, 'success');
          await loadAlerts();
        } catch (err) {
          showToast(err.message, 'error');
          setButtonLoading(btn, false);
        }
      });
    });

    alertInboxEl.querySelectorAll('.alert-photo-thumb').forEach((img) => {
      img.addEventListener('click', () => {
        document.getElementById('photoModalImg').src = img.dataset.fullSrc;
        photoModal.classList.add('is-open');
      });
    });
  }

  // --- Scan Activity Dispatch Ticker ---
  async function loadLogs() {
    const data = await apiRequest('/api/vehicles/logs/recent');
    scanLogs = data.logs || [];
    renderLogs();
  }

  function renderLogs() {
    if (scanLogs.length === 0) {
      scanTickerEl.innerHTML = `
        <div class="empty-state" style="padding:var(--s-2);">
          <p>No QR scans logged yet.</p>
        </div>
      `;
      return;
    }

    scanTickerEl.innerHTML = scanLogs
      .slice(0, 12)
      .map((l) => {
        const gps = l.gps_coordinates
          ? `<a href="https://maps.google.com/?q=${encodeURIComponent(l.gps_coordinates)}" target="_blank" rel="noopener" style="color:var(--accent-teal);">GPS</a>`
          : '';
        return `
          <div class="ticker-item">
            <div>
              <strong>${escapeHtml(l.plate_number)}</strong>
              <span class="status-badge" style="padding:1px 6px; margin-left:4px;">${escapeHtml(l.alert_type)}</span>
              ${gps}
            </div>
            <span style="color:var(--ink-muted);">${escapeHtml(formatUtcTimestamp(l.scan_timestamp))}</span>
          </div>
        `;
      })
      .join('');
  }

  // --- Add Vehicle Modal ---
  function openAddModal() {
    document.getElementById('addVehicleForm').reset();
    document.getElementById('addVehicleAlert').classList.remove('is-visible');
    document.querySelectorAll('#addVehicleForm .field-error').forEach((el) => (el.textContent = ''));
    document.querySelectorAll('#addVehicleForm .is-invalid').forEach((el) => el.classList.remove('is-invalid'));
    addModal.classList.add('is-open');
  }

  function closeAddModal() {
    addModal.classList.remove('is-open');
  }

  document.getElementById('openAddVehicleBtn').addEventListener('click', openAddModal);
  document.getElementById('closeAddModalBtn').addEventListener('click', closeAddModal);
  document.getElementById('cancelAddModalBtn').addEventListener('click', closeAddModal);

  document.getElementById('addVehicleForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = e.target;
    const alertBox = document.getElementById('addVehicleAlert');
    alertBox.classList.remove('is-visible');
    form.querySelectorAll('.field-error').forEach((el) => (el.textContent = ''));
    form.querySelectorAll('.is-invalid').forEach((el) => el.classList.remove('is-invalid'));

    const payload = {
      plate_number: form.plate_number.value.trim().toUpperCase(),
      vehicle_type: form.vehicle_type.value,
      vehicle_model: form.vehicle_model.value.trim(),
      driver_phone: form.driver_phone.value.trim(),
      family_phone: form.family_phone.value.trim(),
      blood_group: form.blood_group.value,
      vault_pin: form.vault_pin.value.trim(),
      allergies: form.allergies.value.trim(),
      medical_notes: form.medical_notes.value.trim()
    };

    if (payload.vault_pin && !/^\d{4}$/.test(payload.vault_pin)) {
      const errEl = form.querySelector('[data-err="vault_pin"]');
      if (errEl) errEl.textContent = 'PIN must be exactly 4 digits.';
      form.vault_pin.classList.add('is-invalid');
      return;
    }

    const saveBtn = document.getElementById('saveVehicleBtn');
    setButtonLoading(saveBtn, true, 'ISSUING SLUG...');
    try {
      const created = await apiRequest('/api/vehicles', {
        method: 'POST',
        body: payload
      });
      closeAddModal();
      showToast(`Registered ${created.vehicle.plate_number} (${created.vehicle.vehicle_uuid}).`, 'success');
      await refreshAll();
    } catch (err) {
      if (err.field) {
        const errEl = form.querySelector(`[data-err="${err.field}"]`);
        const inputEl = form.querySelector(`[name="${err.field}"]`);
        if (errEl) errEl.textContent = err.message;
        if (inputEl) inputEl.classList.add('is-invalid');
      } else {
        alertBox.textContent = err.message;
        alertBox.classList.add('is-visible');
      }
    } finally {
      setButtonLoading(saveBtn, false);
    }
  });

  // --- Digital Glovebox Manager Modal ---
  async function openVaultModal(vehicle) {
    activeVaultVehicle = vehicle;
    document.getElementById('vaultVehicleLabel').textContent = `${vehicle.plate_number} // ${vehicle.vehicle_uuid}`;
    document.getElementById('newVaultPin').value = '';
    document.getElementById('pinUpdateErr').textContent = '';
    document.getElementById('vaultDocFile').value = '';
    vaultModal.classList.add('is-open');
    await loadVaultDocs();
  }

  async function loadVaultDocs() {
    if (!activeVaultVehicle) return;
    const listEl = document.getElementById('vaultDocsList');
    listEl.innerHTML = '<div class="label-caps">Loading vault records...</div>';
    try {
      const data = await apiRequest(`/api/vault/owner/${encodeURIComponent(activeVaultVehicle.vehicle_uuid)}`);
      const docs = data.documents || [];
      if (docs.length === 0) {
        listEl.innerHTML = `<div class="empty-state" style="padding:var(--s-2);"><p>No RC, Insurance, or PUC documents uploaded yet.</p></div>`;
        return;
      }
      listEl.innerHTML = docs
        .map(
          (d) => `
          <div class="ticker-item" style="padding:10px 12px;">
            <div>
              <span class="status-badge is-teal">${escapeHtml(d.doc_type)}</span>
              <span style="margin-left:8px;">${escapeHtml(d.original_name || d.doc_type)}</span>
            </div>
            <div style="display:flex; gap:6px;">
              <a class="btn btn-sm" target="_blank" href="/api/vault/public/${encodeURIComponent(activeVaultVehicle.vehicle_uuid)}/file/${d.doc_id}">View</a>
              <button type="button" class="btn btn-sm vault-del-btn" data-doc-id="${d.doc_id}" style="color:var(--accent-red);">Delete</button>
            </div>
          </div>
        `
        )
        .join('');

      listEl.querySelectorAll('.vault-del-btn').forEach((btn) => {
        btn.addEventListener('click', async () => {
          try {
            await apiRequest(
              `/api/vault/owner/${encodeURIComponent(activeVaultVehicle.vehicle_uuid)}/${btn.dataset.docId}`,
              { method: 'DELETE' }
            );
            showToast('Document removed from glovebox.', 'amber');
            await loadVaultDocs();
            await loadVehicles();
          } catch (err) {
            showToast(err.message, 'error');
          }
        });
      });
    } catch (err) {
      listEl.innerHTML = `<div class="form-alert is-error is-visible">${escapeHtml(err.message)}</div>`;
    }
  }

  document.getElementById('pinUpdateForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!activeVaultVehicle) return;
    const pin = document.getElementById('newVaultPin').value.trim();
    const errEl = document.getElementById('pinUpdateErr');
    errEl.textContent = '';

    if (!/^\d{4}$/.test(pin)) {
      errEl.textContent = 'Enter a 4-digit numeric PIN.';
      return;
    }

    const btn = document.getElementById('savePinBtn');
    setButtonLoading(btn, true, 'SAVING...');
    try {
      await apiRequest(`/api/vehicles/${encodeURIComponent(activeVaultVehicle.vehicle_uuid)}`, {
        method: 'PATCH',
        body: { vault_pin: pin }
      });
      document.getElementById('newVaultPin').value = '';
      showToast('4-digit Digital Glovebox PIN updated.', 'success');
      await loadVehicles();
    } catch (err) {
      errEl.textContent = err.message;
    } finally {
      setButtonLoading(btn, false);
    }
  });

  document.getElementById('vaultUploadForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!activeVaultVehicle) return;
    const fileInput = document.getElementById('vaultDocFile');
    if (!fileInput.files || !fileInput.files[0]) {
      showToast('Select a document file first.', 'error');
      return;
    }

    const formData = new FormData();
    formData.append('doc_type', document.getElementById('vaultDocType').value);
    formData.append('document', fileInput.files[0]);

    const btn = document.getElementById('uploadDocBtn');
    setButtonLoading(btn, true, 'UPLOADING...');
    try {
      await apiRequest(`/api/vault/owner/${encodeURIComponent(activeVaultVehicle.vehicle_uuid)}`, {
        method: 'POST',
        body: formData
      });
      fileInput.value = '';
      showToast('Document uploaded to Digital Glovebox.', 'success');
      await loadVaultDocs();
      await loadVehicles();
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setButtonLoading(btn, false);
    }
  });

  document.getElementById('closeVaultModalBtn').addEventListener('click', () => {
    vaultModal.classList.remove('is-open');
  });

  document.getElementById('closePhotoModalBtn').addEventListener('click', () => {
    photoModal.classList.remove('is-open');
  });

  document.getElementById('refreshAllBtn').addEventListener('click', async () => {
    await refreshAll();
    showToast('Console synchronized.', 'success');
  });

  document.getElementById('logoutBtn').addEventListener('click', async () => {
    await apiRequest('/api/auth/logout', { method: 'POST' });
    window.location.href = '/';
  });

  init();
})();
