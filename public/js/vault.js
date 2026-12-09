/* ==========================================================================
   PIN-Locked Digital Glovebox Logic (/v/:vehicle_uuid/vault)
   ========================================================================== */

(function () {
  const { apiRequest, showToast, escapeHtml, formatUtcTimestamp, setButtonLoading } = window.SVQR;

  const vaultRoute = /^\/v\/([^/]+)\/vault\/?$/.exec(window.location.pathname);
  const vehicleUuid = vaultRoute ? vaultRoute[1] : '';
  let pinBuffer = '';
  let isUnlocking = false;

  const scanHref = `/v/${encodeURIComponent(vehicleUuid)}`;
  document.getElementById('backToScanLink').href = scanHref;
  document.getElementById('backBtn').href = scanHref;

  const alertBox = document.getElementById('vaultAlertBox');
  const pinPadPanel = document.getElementById('pinPadPanel');
  const vaultDocsPanel = document.getElementById('vaultDocsPanel');
  const unlockBtn = document.getElementById('unlockVaultBtn');
  const lockBadge = document.getElementById('vaultLockBadge');

  function showError(msg) {
    alertBox.textContent = msg;
    alertBox.classList.add('is-visible');
  }

  function clearError() {
    alertBox.textContent = '';
    alertBox.classList.remove('is-visible');
  }

  function renderPinDots() {
    const dots = document.querySelectorAll('#pinDots .pin-dot');
    dots.forEach((dot, idx) => {
      const filled = idx < pinBuffer.length;
      dot.classList.toggle('is-filled', filled);
      dot.textContent = filled ? '*' : '';
    });
    unlockBtn.disabled = isUnlocking || pinBuffer.length !== 4;
  }

  function pushDigit(d) {
    if (isUnlocking || !/^\d$/.test(d)) return;
    clearError();
    if (pinBuffer.length >= 4) return;
    pinBuffer += d;
    renderPinDots();
    if (pinBuffer.length === 4) {
      attemptUnlock();
    }
  }

  async function init() {
    if (!vehicleUuid) {
      pinPadPanel.style.display = 'none';
      showError('This vault URL is invalid. Return to the vehicle scan page and try again.');
      return;
    }

    try {
      const status = await apiRequest(`/api/vault/public/${encodeURIComponent(vehicleUuid)}/status`);
      document.getElementById('vaultPlate').textContent = status.plate_number;
      document.getElementById('vaultHeaderSlug').textContent = `TAG // ${status.vehicle_uuid}`;
      document.getElementById('vaultModelText').textContent = `${status.vehicle_type} — ${status.vehicle_model}`;

      if (!status.has_pin && !status.unlocked) {
        pinPadPanel.style.display = 'none';
        showError('Owner has not configured a 4-digit Vault PIN for this vehicle yet.');
        return;
      }

      if (status.unlocked) {
        const docsRes = await apiRequest(`/api/vault/public/${encodeURIComponent(vehicleUuid)}/documents`);
        showUnlockedDocs(docsRes.documents || []);
      }
    } catch (err) {
      pinPadPanel.style.display = 'none';
      showError(err.message);
    }
  }

  async function attemptUnlock() {
    if (isUnlocking || pinBuffer.length !== 4) return;
    isUnlocking = true;
    clearError();
    renderPinDots();
    setButtonLoading(unlockBtn, true, 'VERIFYING...');
    try {
      const data = await apiRequest(`/api/vault/public/${encodeURIComponent(vehicleUuid)}/unlock`, {
        method: 'POST',
        body: { pin: pinBuffer }
      });
      showToast('Digital Glovebox unlocked.', 'success');
      showUnlockedDocs(data.documents || []);
    } catch (err) {
      pinBuffer = '';
      renderPinDots();
      showError(err.message);
    } finally {
      isUnlocking = false;
      setButtonLoading(unlockBtn, false);
      renderPinDots();
    }
  }

  function showUnlockedDocs(docs) {
    pinPadPanel.style.display = 'none';
    vaultDocsPanel.style.display = 'flex';
    lockBadge.className = 'status-badge is-teal';
    lockBadge.innerHTML = '<span class="led led-teal"></span> UNLOCKED';

    const container = document.getElementById('vaultDocsContainer');
    if (docs.length === 0) {
      container.innerHTML = `
        <div class="empty-state">
          <h3>Glovebox Empty</h3>
          <p>No RC, Insurance, or PUC documents have been uploaded by the owner for this vehicle yet.</p>
        </div>
      `;
      return;
    }

    container.innerHTML = docs
      .map((d) => {
        const fileUrl = `/api/vault/public/${encodeURIComponent(vehicleUuid)}/file/${d.doc_id}`;
        const isImage = (d.mime_type || '').startsWith('image/');
        const preview = isImage
          ? `<img class="vault-doc-preview" src="${fileUrl}" alt="${escapeHtml(d.doc_type)} document">`
          : `<div class="mono" style="padding:12px; background:var(--bg-putty); border:1.5px solid var(--ink-charcoal); font-size:0.82rem;">PDF Document: ${escapeHtml(d.original_name || d.doc_type)}</div>`;

        return `
          <article class="vault-doc-card">
            <div style="display:flex; align-items:center; justify-content:space-between; gap:var(--s-1);">
              <span class="status-badge is-teal">${escapeHtml(d.doc_type)}</span>
              <span class="label-caps">${escapeHtml(formatUtcTimestamp(d.uploaded_at))}</span>
            </div>
            ${preview}
            <a href="${fileUrl}" target="_blank" rel="noopener" class="btn btn-sm btn-dark">
              Open Full Document
            </a>
          </article>
        `;
      })
      .join('');
  }

  function clearPin() {
    if (isUnlocking) return;
    pinBuffer = '';
    clearError();
    renderPinDots();
  }

  function removePinDigit() {
    if (isUnlocking) return;
    pinBuffer = pinBuffer.slice(0, -1);
    clearError();
    renderPinDots();
  }

  document.getElementById('keypadGrid').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-key], button[data-action]');
    if (!btn) return;
    if (btn.dataset.key) {
      pushDigit(btn.dataset.key);
    } else if (btn.dataset.action === 'clear') {
      clearPin();
    } else if (btn.dataset.action === 'backspace') {
      removePinDigit();
    }
  });

  document.addEventListener('keydown', (e) => {
    if (pinPadPanel.style.display === 'none') return;
    if (/^\d$/.test(e.key)) {
      pushDigit(e.key);
    } else if (e.key === 'Backspace') {
      e.preventDefault();
      removePinDigit();
    } else if (e.key === 'Enter' && pinBuffer.length === 4) {
      e.preventDefault();
      attemptUnlock();
    }
  });

  unlockBtn.addEventListener('click', attemptUnlock);

  document.getElementById('lockVaultBtn').addEventListener('click', async () => {
    await apiRequest(`/api/vault/public/${encodeURIComponent(vehicleUuid)}/lock`, { method: 'POST' });
    pinBuffer = '';
    renderPinDots();
    vaultDocsPanel.style.display = 'none';
    pinPadPanel.style.display = 'block';
    lockBadge.className = 'status-badge is-amber';
    lockBadge.innerHTML = '<span class="led led-amber"></span> LOCKED';
    showToast('Glovebox locked.', 'amber');
  });

  init();
})();
