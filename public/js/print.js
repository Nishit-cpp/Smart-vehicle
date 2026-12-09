/* ==========================================================================
   Print-Ready QR Sticker View (/print/:vehicle_uuid)
   ========================================================================== */

(function () {
  const { apiRequest, escapeHtml } = window.SVQR;

  const parts = window.location.pathname.split('/').filter(Boolean);
  const vehicleUuid = parts[1];

  async function init() {
    const errBox = document.getElementById('printErrorBox');
    try {
      const data = await apiRequest(`/api/public/print/${encodeURIComponent(vehicleUuid)}`);
      const v = data.vehicle;

      document.title = `QR Decal ${v.plate_number} (${v.vehicle_uuid})`;
      document.getElementById('decalTypeBadge').textContent = v.vehicle_type.toUpperCase();
      document.getElementById('decalPlateNumber').textContent = v.plate_number;
      document.getElementById('decalModelName').textContent = v.vehicle_model.toUpperCase();
      document.getElementById('decalSlugLabel').textContent = `TAG: ${v.vehicle_uuid}`;
      document.getElementById('decalScanUrl').textContent = data.scan_url;
      document.getElementById('decalQrContainer').innerHTML = data.qr_svg;
    } catch (err) {
      document.getElementById('decalCard').style.display = 'none';
      errBox.textContent = err.message || 'Unable to load vehicle decal.';
      errBox.classList.add('is-visible');
    }
  }

  document.getElementById('printStickerBtn').addEventListener('click', () => {
    window.print();
  });

  init();
})();
