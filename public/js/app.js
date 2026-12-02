(() => {
  const state = {
    user: null,
    currentPage: 'dashboard',
    packages: [],
    members: [],
    memberFilter: 'all',
    memberSearch: '',
    settings: {},
    scanMode: 'auto',
    sessionScans: [],
    activeCardMember: null,
    activeCardQr: null,
    formPhotoDataUrl: null,
    formRemovePhoto: false,
    formWebcamStream: null
  };

  const $ = (id) => document.getElementById(id);

  function escapeHtml(str) {
    return String(str ?? '')
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
      .replaceAll("'", '&#39;');
  }

  function formatRupiah(amount) {
    return 'Rp ' + Number(amount || 0).toLocaleString('id-ID');
  }

  function todayIso() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  function addDaysIso(dateStr, days) {
    const [y, m, d] = dateStr.split('-').map(Number);
    const dt = new Date(y, m - 1, d);
    dt.setDate(dt.getDate() + Number(days));
    return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
  }

  function showToast(message, type = 'success') {
    const container = $('toast-container');
    const el = document.createElement('div');
    el.className = `toast ${type}`;
    el.textContent = message;
    container.appendChild(el);
    setTimeout(() => el.remove(), 3800);
  }

  async function api(url, options = {}) {
    const res = await fetch(url, {
      headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
      ...options
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401 && !url.includes('/api/auth/login')) {
      handleUnauthenticated();
      throw new Error(data.error || 'Sesi berakhir');
    }
    if (!res.ok) {
      const err = new Error(data.error || 'Permintaan gagal');
      err.data = data;
      err.status = res.status;
      throw err;
    }
    return data;
  }

  function openModal(id) {
    $(id).classList.remove('hidden');
  }

  function closeModal(id) {
    $(id).classList.add('hidden');
    if (id === 'modal-member') stopMemberWebcam();
  }

  function statusBadge(member) {
    if (member.effective_status === 'active') {
      return `<span class="pill pill-emerald">Aktif (${member.days_left} hr)</span>`;
    }
    if (member.effective_status === 'expiring') {
      const label = member.days_left === 0 ? 'Habis Hari Ini' : `Hampir Habis (${member.days_left} hr)`;
      return `<span class="pill pill-amber">${label}</span>`;
    }
    if (member.effective_status === 'expired') {
      return `<span class="pill pill-rose">Expired (${Math.abs(member.days_left)} hr lalu)</span>`;
    }
    return `<span class="pill pill-slate">Nonaktif</span>`;
  }

  function avatarHtml(member) {
    if (member.photo_path) {
      return `<img src="${escapeHtml(member.photo_path)}" alt="${escapeHtml(member.full_name)}" class="avatar-sm" />`;
    }
    const initials = String(member.full_name || 'RF')
      .split(/\s+/)
      .slice(0, 2)
      .map((s) => s[0]?.toUpperCase() || '')
      .join('');
    return `<div class="avatar-sm">${escapeHtml(initials || 'RF')}</div>`;
  }

  // Auth & Navigation
  function handleUnauthenticated() {
    state.user = null;
    RayyScanner.stopCamera($('scanner-video'), $('scanner-overlay'), $('camera-status'));
    $('app-shell').classList.add('hidden');
    $('login-view').classList.remove('hidden');
  }

  async function initSession() {
    try {
      const me = await api('/api/auth/me');
      state.user = me.user;
      enterApp();
    } catch {
      handleUnauthenticated();
    }
  }

  async function enterApp() {
    $('login-view').classList.add('hidden');
    $('app-shell').classList.remove('hidden');
    $('current-user-name').textContent = state.user.full_name;
    $('current-user-role').textContent = state.user.role;
    $('user-avatar-initial').textContent = (state.user.full_name || 'A')[0].toUpperCase();

    const isAdmin = state.user.role === 'admin';
    $('admin-only-settings').classList.toggle('hidden', !isAdmin);
    $('btn-add-package').classList.toggle('hidden', !isAdmin);

    await Promise.all([loadPackages(), loadSettings()]);
    navigateTo('dashboard');
  }

  const PAGE_META = {
    dashboard: ['Beranda', 'Ringkasan Oprasional RayyFitness hari ini'],
    scanner: ['Scan Check-In / Out', 'Validasi kartu membership digital via Kamera QR atau USB Scanner'],
    members: ['Data Member & Kartu', 'Kelola member, cetak/download kartu PNG, dan kirim ke WhatsApp'],
    attendance: ['Riwayat Absensi', 'Catatan jam masuk, jam keluar, dan durasi latihan member'],
    payments: ['Pembayaran & Perpanjangan', 'Riwayat transaksi pendaftaran dan perpanjangan paket bulanan'],
    settings: ['Paket & Pengaturan', 'Kelola paket membership, template WhatsApp, dan akun petugas']
  };

  function navigateTo(page) {
    state.currentPage = page;
    document.querySelectorAll('.nav-item').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.page === page);
    });
    document.querySelectorAll('.page').forEach((sec) => {
      sec.classList.toggle('active', sec.id === `page-${page}`);
    });
    const [title, sub] = PAGE_META[page] || ['RayyFitness', ''];
    $('page-title').textContent = title;
    $('page-subtitle').textContent = sub;

    // Close mobile sidebar
    $('sidebar').classList.remove('open');
    $('sidebar-backdrop').classList.add('hidden');

    if (page !== 'scanner' && RayyScanner.isRunning()) {
      stopScannerCameraUI();
    }

    if (page === 'dashboard') loadDashboard();
    else if (page === 'scanner') $('manual-scan-input').focus();
    else if (page === 'members') loadMembers();
    else if (page === 'attendance') loadAttendance();
    else if (page === 'payments') loadPayments();
    else if (page === 'settings') loadSettingsPage();
  }

  // Loaders
  async function loadPackages() {
    const res = await api('/api/packages');
    state.packages = res.packages || [];
  }

  async function loadSettings() {
    const res = await api('/api/settings');
    state.settings = res.settings || {};
    $('sidebar-gym-name').textContent = state.settings.gym_name || 'RayyFitness';
  }

  async function loadDashboard() {
    const data = await api('/api/dashboard');
    state.settings = data.settings || state.settings;
    const s = data.stats;

    $('dashboard-stats').innerHTML = `
      <div class="stat-card">
        <div class="stat-label">Sedang Latihan Sekarang</div>
        <div class="stat-value" style="color: var(--lime)">${s.checked_in_now}</div>
        <div class="stat-foot">${s.checkins_today} total check-in hari ini</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">Member Aktif</div>
        <div class="stat-value" style="color: var(--emerald)">${s.active + s.expiring}</div>
        <div class="stat-foot">Dari total ${s.total_members} member terdaftar</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">Hampir Habis &amp; Expired</div>
        <div class="stat-value" style="color: var(--amber)">${s.expiring} <span style="font-size:15px;color:var(--rose)">/ ${s.expired} exp</span></div>
        <div class="stat-foot">Siap diingatkan via WhatsApp</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">Pemasukan Bulan Ini</div>
        <div class="stat-value" style="color: var(--cyan); font-size:22px">${formatRupiah(s.revenue_month)}</div>
        <div class="stat-foot">Hari ini: ${formatRupiah(s.revenue_today)}</div>
      </div>
    `;

    $('badge-checked-in-count').textContent = `${data.checked_in_members.length} orang`;
    const checkedEl = $('dash-checked-in-list');
    if (data.checked_in_members.length === 0) {
      checkedEl.innerHTML = `<div class="muted-text">Belum ada member yang sedang latihan saat ini.</div>`;
    } else {
      checkedEl.innerHTML = data.checked_in_members
        .map(
          (m) => `
          <div class="list-item">
            <div class="member-mini">
              ${avatarHtml(m)}
              <div>
                <div><strong>${escapeHtml(m.full_name)}</strong> <span class="muted-text">(${escapeHtml(m.member_code)})</span></div>
                <div class="muted-text">Masuk pukul ${escapeHtml(m.open_session.check_in_at.slice(11, 16))} • ${escapeHtml(m.package_name)}</div>
              </div>
            </div>
            <button class="btn btn-secondary btn-xs" data-manual-checkout="${m.open_session.id}">Check-Out</button>
          </div>`
        )
        .join('');
    }

    const expEl = $('dash-expiring-list');
    const attention = [...data.expiring_members, ...data.expired_members].slice(0, 6);
    if (attention.length === 0) {
      expEl.innerHTML = `<div class="muted-text">Semua member aktif dalam kondisi aman.</div>`;
    } else {
      expEl.innerHTML = attention
        .map(
          (m) => `
          <div class="list-item">
            <div class="member-mini">
              ${avatarHtml(m)}
              <div>
                <div><strong>${escapeHtml(m.full_name)}</strong> ${statusBadge(m)}</div>
                <div class="muted-text">${escapeHtml(m.member_code)} • Habis: ${RayyCard.formatIndoDate(m.end_date)}</div>
              </div>
            </div>
            <div class="action-group">
              <button class="btn btn-whatsapp btn-xs" data-wa-remind="${m.id}">WA</button>
              <button class="btn btn-secondary btn-xs" data-open-renew="${m.id}">Perpanjang</button>
            </div>
          </div>`
        )
        .join('');
    }

    const logsEl = $('dash-recent-logs');
    if (data.recent_logs.length === 0) {
      logsEl.innerHTML = `<tr><td colspan="6" class="muted-text">Belum ada riwayat absensi.</td></tr>`;
    } else {
      logsEl.innerHTML = data.recent_logs
        .map(
          (l) => `
          <tr>
            <td><strong>${escapeHtml(l.full_name)}</strong><div class="muted-text">${escapeHtml(l.member_code)}</div></td>
            <td>${escapeHtml(l.package_name)}</td>
            <td>${escapeHtml(l.check_in_at.slice(0, 16))}</td>
            <td>${l.check_out_at ? escapeHtml(l.check_out_at.slice(0, 16)) : '<span class="muted-text">-</span>'}</td>
            <td>${l.duration_minutes ? `${l.duration_minutes} mnt` : '-'}</td>
            <td>${l.check_out_at ? '<span class="pill pill-slate">Selesai</span>' : '<span class="pill pill-lime">Di Gym</span>'}</td>
          </tr>`
        )
        .join('');
    }
  }

  // Members page
  async function loadMembers() {
    const params = new URLSearchParams({
      filter: state.memberFilter,
      search: state.memberSearch
    });
    const data = await api(`/api/members?${params.toString()}`);
    state.members = data.members || [];
    renderMembersTable();
  }

  function renderMembersTable() {
    const tbody = $('members-table-body');
    if (state.members.length === 0) {
      tbody.innerHTML = `<tr><td colspan="6" class="muted-text">Tidak ada data member yang sesuai filter.</td></tr>`;
      return;
    }

    tbody.innerHTML = state.members
      .map(
        (m) => `
        <tr>
          <td>
            <div class="member-mini">
              ${avatarHtml(m)}
              <div>
                <div><strong>${escapeHtml(m.full_name)}</strong> ${m.is_checked_in ? '<span class="pill pill-cyan">Di Gym</span>' : ''}</div>
                <div class="muted-text"><code>${escapeHtml(m.member_code)}</code></div>
              </div>
            </div>
          </td>
          <td>+${escapeHtml(m.phone_wa)}</td>
          <td>${escapeHtml(m.package_name)}</td>
          <td>
            <div>${RayyCard.formatIndoDate(m.start_date)} — <strong>${RayyCard.formatIndoDate(m.end_date)}</strong></div>
          </td>
          <td>${statusBadge(m)}</td>
          <td class="text-right">
            <div class="action-group">
              <button class="btn btn-primary btn-xs" data-open-card="${m.id}">🪪 Kartu &amp; WA</button>
              <button class="btn btn-secondary btn-xs" data-open-renew="${m.id}">🔄 Perpanjang</button>
              <button class="btn btn-ghost btn-xs" data-open-detail="${m.id}">Detail</button>
              <button class="btn btn-ghost btn-xs" data-edit-member="${m.id}">Edit</button>
            </div>
          </td>
        </tr>`
      )
      .join('');
  }

  // Member Create / Edit Modal
  function populatePackageSelect(selectEl, selectedId = null, activeOnly = true) {
    const list = activeOnly ? state.packages.filter((p) => p.is_active) : state.packages;
    selectEl.innerHTML = list
      .map(
        (p) =>
          `<option value="${p.id}" data-days="${p.duration_days}" data-price="${p.price}" data-name="${escapeHtml(p.name)}">${escapeHtml(p.name)} (${p.duration_days} hr — ${formatRupiah(p.price)})</option>`
      )
      .join('');
    if (selectedId) selectEl.value = String(selectedId);
  }

  function applySelectedPackageToMemberForm() {
    const opt = $('mf-package').selectedOptions[0];
    if (!opt) return;
    const days = Number(opt.dataset.days || 30);
    const price = Number(opt.dataset.price || 0);
    const start = $('mf-start-date').value || todayIso();
    $('mf-end-date').value = days === 1 ? start : addDaysIso(start, days);
    if (!$('mf-id').value) {
      $('mf-amount').value = price;
    }
  }

  function resetPhotoUI(photoPath = '') {
    state.formPhotoDataUrl = null;
    state.formRemovePhoto = false;
    stopMemberWebcam();
    if (photoPath) {
      $('mf-photo-preview').src = photoPath;
      $('mf-photo-preview').classList.remove('hidden');
      $('mf-photo-placeholder').classList.add('hidden');
      $('mf-btn-remove-photo').classList.remove('hidden');
    } else {
      $('mf-photo-preview').src = '';
      $('mf-photo-preview').classList.add('hidden');
      $('mf-photo-placeholder').classList.remove('hidden');
      $('mf-btn-remove-photo').classList.add('hidden');
    }
  }

  function stopMemberWebcam() {
    if (state.formWebcamStream) {
      state.formWebcamStream.getTracks().forEach((t) => t.stop());
      state.formWebcamStream = null;
    }
    $('mf-webcam-video').classList.add('hidden');
    $('mf-btn-snap').classList.add('hidden');
    $('mf-btn-webcam').textContent = '📸 Kamera';
  }

  function openMemberModal(member = null) {
    const isEdit = Boolean(member);
    $('modal-member-title').textContent = isEdit ? `Edit Member — ${member.member_code}` : 'Daftar Member Baru';
    $('mf-id').value = isEdit ? member.id : '';
    $('mf-name').value = isEdit ? member.full_name : '';
    $('mf-phone').value = isEdit ? member.phone_wa : '';
    $('mf-gender').value = isEdit ? member.gender : 'L';
    $('mf-notes').value = isEdit ? member.notes : '';

    populatePackageSelect($('mf-package'), isEdit ? member.package_id : null, !isEdit);
    $('mf-start-date').value = isEdit ? member.start_date : todayIso();

    if (isEdit) {
      $('mf-end-date').value = member.end_date;
      $('mf-payment-section').classList.add('hidden');
      $('mf-status-section').classList.remove('hidden');
      $('mf-status').value = member.status;
      resetPhotoUI(member.photo_path);
    } else {
      $('mf-payment-section').classList.remove('hidden');
      $('mf-status-section').classList.add('hidden');
      applySelectedPackageToMemberForm();
      resetPhotoUI('');
    }
    openModal('modal-member');
  }

  function compressImageToDataUrl(imgSource, maxSize = 420) {
    const canvas = document.createElement('canvas');
    const w = imgSource.videoWidth || imgSource.width;
    const h = imgSource.videoHeight || imgSource.height;
    const scale = Math.min(1, maxSize / Math.max(w, h));
    canvas.width = Math.round(w * scale);
    canvas.height = Math.round(h * scale);
    canvas.getContext('2d').drawImage(imgSource, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.85);
  }

  // Digital Card & WhatsApp Modal
  async function openCardModal(memberId) {
    const data = await api(`/api/members/${memberId}`);
    state.activeCardMember = data.member;
    state.activeCardQr = data.qr_data_url;

    $('card-modal-member-name').textContent = `${data.member.full_name} (${data.member.member_code})`;
    $('wa-target-phone').value = `+${data.member.phone_wa}`;

    const tpl = state.settings.wa_template_card || '';
    $('wa-message-preview').value = RayyCard.formatWhatsAppTemplate(tpl, data.member);
    $('wa-copy-hint').textContent = '';

    openModal('modal-card');
    await RayyCard.renderCard($('membership-card-canvas'), data.member, data.qr_data_url, state.settings);
  }

  function sendReminderWhatsApp(member) {
    const tpl = state.settings.wa_template_reminder || '';
    const msg = RayyCard.formatWhatsAppTemplate(tpl, member);
    RayyCard.openWhatsApp(member.phone_wa, msg);
  }

  // Renewal Modal
  async function openRenewModal(memberId) {
    const data = await api(`/api/members/${memberId}`);
    const m = data.member;
    $('rf-member-id').value = m.id;
    $('rf-member-banner').innerHTML = `
      <div><strong>${escapeHtml(m.full_name)}</strong> (${escapeHtml(m.member_code)})</div>
      <div class="muted-text">Paket saat ini: ${escapeHtml(m.package_name)} • Berakhir: ${RayyCard.formatIndoDate(m.end_date)} ${statusBadge(m)}</div>
    `;
    populatePackageSelect($('rf-package'), m.package_id, true);
    const opt = $('rf-package').selectedOptions[0];
    $('rf-amount').value = opt ? opt.dataset.price : 0;
    $('rf-notes').value = '';
    openModal('modal-renew');
  }

  // Member Detail Modal
  async function openDetailModal(memberId) {
    const data = await api(`/api/members/${memberId}`);
    const m = data.member;
    const isAdmin = state.user.role === 'admin';

    $('member-detail-body').innerHTML = `
      <div class="list-item" style="margin-bottom:14px">
        <div class="member-mini">
          ${avatarHtml(m)}
          <div>
            <div style="font-size:16px"><strong>${escapeHtml(m.full_name)}</strong> ${statusBadge(m)}</div>
            <div class="muted-text">ID: <code>${escapeHtml(m.member_code)}</code> • WA: +${escapeHtml(m.phone_wa)} • Paket: ${escapeHtml(m.package_name)}</div>
            <div class="muted-text">Berlaku: ${RayyCard.formatIndoDate(m.start_date)} s/d ${RayyCard.formatIndoDate(m.end_date)}</div>
          </div>
        </div>
        <div class="action-group">
          <button class="btn btn-primary btn-sm" id="detail-btn-card">🪪 Kartu &amp; WA</button>
          <button class="btn btn-secondary btn-sm" id="detail-btn-renew">🔄 Perpanjang</button>
          ${isAdmin ? `<button class="btn btn-danger btn-sm" id="detail-btn-delete">Hapus</button>` : ''}
        </div>
      </div>

      <div class="grid-2">
        <div>
          <h4 class="section-mini-title">Riwayat Absensi Terakhir</h4>
          <div class="table-wrap">
            <table>
              <thead><tr><th>Masuk</th><th>Keluar</th><th>Durasi</th></tr></thead>
              <tbody>
                ${
                  data.attendance.length
                    ? data.attendance
                        .map(
                          (a) =>
                            `<tr><td>${escapeHtml(a.check_in_at.slice(0, 16))}</td><td>${a.check_out_at ? escapeHtml(a.check_out_at.slice(11, 16)) : '-'}</td><td>${a.duration_minutes ? `${a.duration_minutes} mnt` : 'Di gym'}</td></tr>`
                        )
                        .join('')
                    : '<tr><td colspan="3" class="muted-text">Belum ada absensi</td></tr>'
                }
              </tbody>
            </table>
          </div>
        </div>
        <div>
          <h4 class="section-mini-title">Riwayat Pembayaran</h4>
          <div class="table-wrap">
            <table>
              <thead><tr><th>Tanggal</th><th>Paket</th><th>Nominal</th></tr></thead>
              <tbody>
                ${
                  data.payments.length
                    ? data.payments
                        .map(
                          (p) =>
                            `<tr><td>${escapeHtml(p.payment_date.slice(0, 10))}</td><td>${escapeHtml(p.package_name)} (${escapeHtml(p.payment_method)})</td><td>${formatRupiah(p.amount)}</td></tr>`
                        )
                        .join('')
                    : '<tr><td colspan="3" class="muted-text">Belum ada transaksi</td></tr>'
                }
              </tbody>
            </table>
          </div>
        </div>
      </div>
    `;

    $('detail-btn-card').onclick = () => {
      closeModal('modal-detail');
      openCardModal(m.id);
    };
    $('detail-btn-renew').onclick = () => {
      closeModal('modal-detail');
      openRenewModal(m.id);
    };
    if ($('detail-btn-delete')) {
      $('detail-btn-delete').onclick = async () => {
        if (!confirm(`Yakin ingin menghapus member ${m.full_name} (${m.member_code}) beserta lognya?`)) return;
        await api(`/api/members/${m.id}`, { method: 'DELETE' });
        showToast('Member berhasil dihapus');
        closeModal('modal-detail');
        loadMembers();
      };
    }

    openModal('modal-detail');
  }

  // Scanner Logic
  async function processScanCode(rawCode, scanMethod = 'manual') {
    const code = String(rawCode || '').trim();
    if (!code) return;

    const panel = $('scan-result-panel');
    try {
      const res = await api('/api/attendance/scan', {
        method: 'POST',
        body: JSON.stringify({ code, mode: state.scanMode, scan_method: scanMethod })
      });

      const m = res.member;
      const isWarning = Boolean(res.warning);
      RayyScanner.playTone(isWarning ? 'warning' : res.action);

      panel.className = `scan-result-card ${isWarning ? 'warning' : 'success'}`;
      panel.innerHTML = `
        <div class="member-mini">
          ${avatarHtml(m)}
          <div>
            <div style="font-size:17px"><strong>${res.action === 'checkin' ? '✅ CHECK-IN BERHASIL' : '👋 CHECK-OUT BERHASIL'}</strong></div>
            <div>${escapeHtml(m.full_name)} (<code>${escapeHtml(m.member_code)}</code>)</div>
          </div>
        </div>
        <div class="mt-12">
          <div>${escapeHtml(res.message)}</div>
          ${res.warning ? `<div class="mt-8" style="color:var(--amber);font-weight:700">⚠️ ${escapeHtml(res.warning)}</div>` : ''}
          <div class="muted-text mt-8">Paket: ${escapeHtml(m.package_name)} • Berlaku s/d ${RayyCard.formatIndoDate(m.end_date)}</div>
        </div>
      `;

      state.sessionScans.unshift({
        time: new Date().toTimeString().slice(0, 5),
        name: m.full_name,
        code: m.member_code,
        action: res.action === 'checkin' ? 'Masuk' : 'Keluar',
        ok: true
      });
      renderSessionScanFeed();
      showToast(res.message, isWarning ? 'warning' : 'success');
    } catch (err) {
      RayyScanner.playTone('error');
      const m = err.data?.member;
      panel.className = 'scan-result-card error';
      panel.innerHTML = `
        <div style="font-size:17px;color:#fb7185"><strong>⛔ SCAN DITOLAK</strong></div>
        <div class="mt-8">${escapeHtml(err.message)}</div>
        ${
          m
            ? `<div class="mt-12">
                <div><strong>${escapeHtml(m.full_name)}</strong> (${escapeHtml(m.member_code)})</div>
                <div class="muted-text">Berakhir: ${RayyCard.formatIndoDate(m.end_date)}</div>
                <div class="mt-8">
                  <button class="btn btn-primary btn-sm" id="scan-err-renew">🔄 Perpanjang Paket Sekarang</button>
                  <button class="btn btn-whatsapp btn-sm" id="scan-err-wa">💬 Hubungi WA</button>
                </div>
              </div>`
            : ''
        }
      `;
      if (m) {
        $('scan-err-renew').onclick = () => openRenewModal(m.id);
        $('scan-err-wa').onclick = () => sendReminderWhatsApp(m);
      }

      state.sessionScans.unshift({
        time: new Date().toTimeString().slice(0, 5),
        name: m ? m.full_name : code,
        code: m ? m.member_code : '-',
        action: err.data?.code || 'Ditolak',
        ok: false
      });
      renderSessionScanFeed();
    }
  }

  function renderSessionScanFeed() {
    const feed = $('session-scan-feed');
    const items = state.sessionScans.slice(0, 8);
    if (!items.length) {
      feed.innerHTML = `<div class="muted-text">Belum ada aktivitas scan pada sesi ini.</div>`;
      return;
    }
    feed.innerHTML = items
      .map(
        (s) => `
        <div class="list-item">
          <div>
            <strong>${escapeHtml(s.name)}</strong> <span class="muted-text">(${escapeHtml(s.code)})</span>
          </div>
          <div>
            <span class="pill ${s.ok ? 'pill-emerald' : 'pill-rose'}">${escapeHtml(s.action)}</span>
            <span class="muted-text">${escapeHtml(s.time)}</span>
          </div>
        </div>`
      )
      .join('');
  }

  async function startScannerCameraUI() {
    const videoEl = $('scanner-video');
    const overlayEl = $('scanner-overlay');
    const statusEl = $('camera-status');
    const selectEl = $('camera-select');

    try {
      const cameras = await RayyScanner.listCameras();
      if (cameras.length > 0) {
        selectEl.innerHTML = cameras
          .map((c, idx) => `<option value="${escapeHtml(c.deviceId)}">${escapeHtml(c.label || `Kamera ${idx + 1}`)}</option>`)
          .join('');
        selectEl.classList.remove('hidden');
      }

      videoEl.classList.remove('hidden');
      overlayEl.classList.remove('hidden');
      $('camera-placeholder').classList.add('hidden');
      $('btn-start-camera').classList.add('hidden');
      $('btn-stop-camera').classList.remove('hidden');

      await RayyScanner.startCamera(videoEl, overlayEl, statusEl, selectEl.value || null, (decoded) => {
        processScanCode(decoded, 'camera');
      });
    } catch (err) {
      stopScannerCameraUI();
      showToast(err.message || 'Gagal mengaktifkan kamera', 'error');
    }
  }

  function stopScannerCameraUI() {
    RayyScanner.stopCamera($('scanner-video'), $('scanner-overlay'), $('camera-status'));
    $('scanner-video').classList.add('hidden');
    $('scanner-overlay').classList.add('hidden');
    $('camera-placeholder').classList.remove('hidden');
    $('btn-start-camera').classList.remove('hidden');
    $('btn-stop-camera').classList.add('hidden');
  }

  // Attendance Page
  async function loadAttendance() {
    const params = new URLSearchParams({
      date_from: $('att-date-from').value || '',
      date_to: $('att-date-to').value || '',
      status: $('att-status-filter').value || 'all',
      search: $('att-search').value || ''
    });
    const data = await api(`/api/attendance?${params.toString()}`);
    const tbody = $('attendance-table-body');
    if (!data.logs.length) {
      tbody.innerHTML = `<tr><td colspan="7" class="muted-text">Tidak ada data absensi pada filter ini.</td></tr>`;
      return;
    }
    tbody.innerHTML = data.logs
      .map(
        (l) => `
        <tr>
          <td><strong>${escapeHtml(l.full_name)}</strong><div class="muted-text"><code>${escapeHtml(l.member_code)}</code></div></td>
          <td>${escapeHtml(l.package_name)}</td>
          <td>${escapeHtml(l.check_in_at)}</td>
          <td>${l.check_out_at ? escapeHtml(l.check_out_at) : '<span class="pill pill-lime">Belum Check-Out</span>'}</td>
          <td>${l.duration_minutes ? `${l.duration_minutes} menit` : '-'}</td>
          <td><span class="muted-text">${escapeHtml(l.scan_method)} • ${escapeHtml(l.checked_in_by || '-')}</span></td>
          <td class="text-right">
            ${!l.check_out_at ? `<button class="btn btn-secondary btn-xs" data-manual-checkout="${l.id}">Check-Out</button>` : '<span class="muted-text">Selesai</span>'}
          </td>
        </tr>`
      )
      .join('');
    state._lastAttendanceLogs = data.logs;
  }

  // Payments Page
  async function loadPayments() {
    const params = new URLSearchParams({
      date_from: $('pay-date-from').value || '',
      date_to: $('pay-date-to').value || '',
      search: $('pay-search').value || ''
    });
    const data = await api(`/api/payments?${params.toString()}`);
    state._lastPayments = data.payments || [];

    $('payments-summary-cards').innerHTML = `
      <div class="stat-card">
        <div class="stat-label">Total Transaksi Ditampilkan</div>
        <div class="stat-value">${data.payments.length}</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">Total Pemasukan Terfilter</div>
        <div class="stat-value" style="color:var(--lime)">${formatRupiah(data.total_amount)}</div>
      </div>
    `;

    const tbody = $('payments-table-body');
    if (!data.payments.length) {
      tbody.innerHTML = `<tr><td colspan="7" class="muted-text">Belum ada transaksi pembayaran.</td></tr>`;
      return;
    }
    tbody.innerHTML = data.payments
      .map(
        (p) => `
        <tr>
          <td>${escapeHtml(p.payment_date.slice(0, 16))}</td>
          <td><strong>${escapeHtml(p.full_name)}</strong><div class="muted-text">${escapeHtml(p.member_code)}</div></td>
          <td>${escapeHtml(p.package_name)}</td>
          <td>${RayyCard.formatIndoDate(p.period_start)} s/d ${RayyCard.formatIndoDate(p.period_end)}</td>
          <td><span class="pill pill-cyan">${escapeHtml(p.payment_method)}</span></td>
          <td><strong>${formatRupiah(p.amount)}</strong></td>
          <td>${escapeHtml(p.recorded_by || '-')}</td>
        </tr>`
      )
      .join('');
  }

  function downloadCsv(filename, headers, rows) {
    const csvEscape = (v) => `"${String(v ?? '').replaceAll('"', '""')}"`;
    const lines = [headers.map(csvEscape).join(','), ...rows.map((r) => r.map(csvEscape).join(','))];
    const blob = new Blob(['\uFEFF' + lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = filename;
    link.click();
  }

  // Settings Page
  async function loadSettingsPage() {
    await Promise.all([loadPackages(), loadSettings()]);
    const isAdmin = state.user.role === 'admin';

    $('packages-list').innerHTML = state.packages
      .map(
        (p) => `
        <div class="list-item">
          <div>
            <div><strong>${escapeHtml(p.name)}</strong> ${p.is_active ? '' : '<span class="pill pill-slate">Nonaktif</span>'}</div>
            <div class="muted-text">${p.duration_days} hari • ${formatRupiah(p.price)} ${p.description ? '• ' + escapeHtml(p.description) : ''}</div>
          </div>
          ${
            isAdmin
              ? `<div class="action-group">
                  <button class="btn btn-ghost btn-xs" data-edit-pkg="${p.id}">Edit</button>
                  <button class="btn btn-ghost btn-xs" data-toggle-pkg="${p.id}">${p.is_active ? 'Nonaktifkan' : 'Aktifkan'}</button>
                </div>`
              : ''
          }
        </div>`
      )
      .join('');

    if (isAdmin) {
      $('set-gym-name').value = state.settings.gym_name || 'RayyFitness';
      $('set-threshold').value = state.settings.expiring_threshold_days || '7';
      $('set-gym-tagline').value = state.settings.gym_tagline || '';
      $('set-wa-card').value = state.settings.wa_template_card || '';
      $('set-wa-reminder').value = state.settings.wa_template_reminder || '';

      const usersRes = await api('/api/users');
      $('users-list').innerHTML = usersRes.users
        .map(
          (u) => `
          <div class="list-item">
            <div>
              <div><strong>${escapeHtml(u.full_name)}</strong> (<code>${escapeHtml(u.username)}</code>)</div>
              <div class="muted-text">Peran: ${escapeHtml(u.role)} • ${u.is_active ? 'Aktif' : 'Nonaktif'}</div>
            </div>
            ${
              u.id !== state.user.id
                ? `<button class="btn btn-ghost btn-xs" data-toggle-user="${u.id}" data-active="${u.is_active}">${u.is_active ? 'Nonaktifkan' : 'Aktifkan'}</button>`
                : '<span class="pill pill-lime">Anda</span>'
            }
          </div>`
        )
        .join('');
    }
  }

  // Event Bindings
  function bindEvents() {
    $('login-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      $('login-error').classList.add('hidden');
      try {
        const res = await api('/api/auth/login', {
          method: 'POST',
          body: JSON.stringify({
            username: $('login-username').value,
            password: $('login-password').value
          })
        });
        state.user = res.user;
        $('login-password').value = '';
        await enterApp();
      } catch (err) {
        $('login-error').textContent = err.message;
        $('login-error').classList.remove('hidden');
      }
    });

    $('btn-logout').addEventListener('click', async () => {
      await api('/api/auth/logout', { method: 'POST' });
      handleUnauthenticated();
    });

    document.querySelectorAll('.nav-item').forEach((btn) => {
      btn.addEventListener('click', () => navigateTo(btn.dataset.page));
    });

    $('btn-mobile-menu').addEventListener('click', () => {
      $('sidebar').classList.toggle('open');
      $('sidebar-backdrop').classList.toggle('hidden');
    });
    $('sidebar-backdrop').addEventListener('click', () => {
      $('sidebar').classList.remove('open');
      $('sidebar-backdrop').classList.add('hidden');
    });

    $('btn-quick-scan').addEventListener('click', () => navigateTo('scanner'));
    $('btn-quick-add-member').addEventListener('click', () => openMemberModal());
    $('btn-add-member').addEventListener('click', () => openMemberModal());
    $('btn-view-expiring').addEventListener('click', () => {
      state.memberFilter = 'attention';
      document.querySelectorAll('.filter-pill').forEach((p) => p.classList.remove('active'));
      navigateTo('members');
    });
    $('btn-view-all-logs').addEventListener('click', () => navigateTo('attendance'));

    // Modal close buttons
    document.querySelectorAll('[data-close-modal]').forEach((btn) => {
      btn.addEventListener('click', () => closeModal(btn.dataset.closeModal));
    });

    // Member filters & search
    document.querySelectorAll('.filter-pill').forEach((pill) => {
      pill.addEventListener('click', () => {
        document.querySelectorAll('.filter-pill').forEach((p) => p.classList.remove('active'));
        pill.classList.add('active');
        state.memberFilter = pill.dataset.filter;
        loadMembers();
      });
    });

    let searchTimer = null;
    $('member-search-input').addEventListener('input', (e) => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => {
        state.memberSearch = e.target.value;
        loadMembers();
      }, 220);
    });

    // Member form events
    $('mf-package').addEventListener('change', applySelectedPackageToMemberForm);
    $('mf-start-date').addEventListener('change', () => {
      if (!$('mf-id').value) applySelectedPackageToMemberForm();
    });

    $('mf-photo-file').addEventListener('change', (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        const img = new Image();
        img.onload = () => {
          const compressed = compressImageToDataUrl(img);
          state.formPhotoDataUrl = compressed;
          state.formRemovePhoto = false;
          $('mf-photo-preview').src = compressed;
          $('mf-photo-preview').classList.remove('hidden');
          $('mf-photo-placeholder').classList.add('hidden');
          $('mf-btn-remove-photo').classList.remove('hidden');
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });

    $('mf-btn-webcam').addEventListener('click', async () => {
      if (state.formWebcamStream) {
        stopMemberWebcam();
        return;
      }
      try {
        state.formWebcamStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user' } });
        const vid = $('mf-webcam-video');
        vid.srcObject = state.formWebcamStream;
        await vid.play();
        vid.classList.remove('hidden');
        $('mf-btn-snap').classList.remove('hidden');
        $('mf-btn-webcam').textContent = 'Tutup Kamera';
      } catch {
        showToast('Tidak dapat mengakses webcam', 'error');
      }
    });

    $('mf-btn-snap').addEventListener('click', () => {
      const vid = $('mf-webcam-video');
      const compressed = compressImageToDataUrl(vid);
      state.formPhotoDataUrl = compressed;
      state.formRemovePhoto = false;
      $('mf-photo-preview').src = compressed;
      $('mf-photo-preview').classList.remove('hidden');
      $('mf-photo-placeholder').classList.add('hidden');
      $('mf-btn-remove-photo').classList.remove('hidden');
      stopMemberWebcam();
    });

    $('mf-btn-remove-photo').addEventListener('click', () => {
      state.formPhotoDataUrl = null;
      state.formRemovePhoto = true;
      $('mf-photo-preview').classList.add('hidden');
      $('mf-photo-placeholder').classList.remove('hidden');
      $('mf-btn-remove-photo').classList.add('hidden');
    });

    $('member-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const id = $('mf-id').value;
      const pkgOpt = $('mf-package').selectedOptions[0];
      const payload = {
        full_name: $('mf-name').value.trim(),
        phone_wa: $('mf-phone').value.trim(),
        gender: $('mf-gender').value,
        package_id: $('mf-package').value ? Number($('mf-package').value) : null,
        package_name: pkgOpt ? pkgOpt.dataset.name : undefined,
        start_date: $('mf-start-date').value,
        end_date: $('mf-end-date').value,
        notes: $('mf-notes').value.trim(),
        photo_data_url: state.formPhotoDataUrl,
        remove_photo: state.formRemovePhoto
      };

      if (!id) {
        payload.amount = Number($('mf-amount').value || 0);
        payload.payment_method = $('mf-payment-method').value;
      } else {
        payload.status = $('mf-status').value;
      }

      try {
        if (id) {
          await api(`/api/members/${id}`, { method: 'PUT', body: JSON.stringify(payload) });
          showToast('Data member berhasil diperbarui');
          closeModal('modal-member');
          if (state.currentPage === 'members') loadMembers();
          else loadDashboard();
        } else {
          const created = await api('/api/members', { method: 'POST', body: JSON.stringify(payload) });
          showToast(`Member ${created.member.full_name} (${created.member.member_code}) berhasil dibuat!`);
          closeModal('modal-member');
          if (state.currentPage === 'members') loadMembers();
          else loadDashboard();
          openCardModal(created.member.id);
        }
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    // Card modal actions
    $('btn-download-card').addEventListener('click', () => {
      if (!state.activeCardMember) return;
      const safeName = state.activeCardMember.full_name.replace(/[^a-zA-Z0-9_-]+/g, '_');
      RayyCard.downloadCanvasPng(
        $('membership-card-canvas'),
        `Kartu-RayyFitness-${state.activeCardMember.member_code}-${safeName}.png`
      );
      showToast('Kartu PNG berhasil diunduh');
    });

    $('btn-copy-card').addEventListener('click', async () => {
      try {
        const copied = await RayyCard.copyCanvasToClipboard($('membership-card-canvas'));
        if (copied) {
          showToast('Gambar kartu disalin ke clipboard! Tinggal Ctrl+V di WhatsApp.');
        } else {
          showToast('Browser tidak mendukung salin gambar langsung, silakan klik Download PNG.', 'warning');
        }
      } catch {
        showToast('Gagal menyalin gambar, gunakan Download PNG.', 'warning');
      }
    });

    $('btn-send-wa-card').addEventListener('click', async () => {
      if (!state.activeCardMember) return;
      const canvas = $('membership-card-canvas');
      let copied = false;
      try {
        copied = await RayyCard.copyCanvasToClipboard(canvas);
      } catch {
        copied = false;
      }

      if (copied) {
        $('wa-copy-hint').textContent = '✅ Gambar kartu sudah tersalin! Di WhatsApp Web tinggal tekan Ctrl+V lalu kirim.';
      } else {
        const safeName = state.activeCardMember.full_name.replace(/[^a-zA-Z0-9_-]+/g, '_');
        RayyCard.downloadCanvasPng(canvas, `Kartu-RayyFitness-${state.activeCardMember.member_code}-${safeName}.png`);
        $('wa-copy-hint').textContent = '⬇️ Gambar kartu diunduh otomatis. Lampirkan file PNG tersebut di chat WhatsApp.';
      }
      RayyCard.openWhatsApp(state.activeCardMember.phone_wa, $('wa-message-preview').value);
    });

    // Renew modal
    $('rf-package').addEventListener('change', () => {
      const opt = $('rf-package').selectedOptions[0];
      if (opt) $('rf-amount').value = opt.dataset.price;
    });

    $('renew-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const memberId = $('rf-member-id').value;
      const opt = $('rf-package').selectedOptions[0];
      try {
        await api(`/api/members/${memberId}/renew`, {
          method: 'POST',
          body: JSON.stringify({
            package_id: Number($('rf-package').value),
            package_name: opt ? opt.dataset.name : undefined,
            duration_days: opt ? Number(opt.dataset.days) : undefined,
            extend_from: $('rf-extend-from').value,
            amount: Number($('rf-amount').value || 0),
            payment_method: $('rf-method').value,
            notes: $('rf-notes').value.trim()
          })
        });
        showToast('Perpanjangan membership berhasil disimpan!');
        closeModal('modal-renew');
        if (state.currentPage === 'members') loadMembers();
        else if (state.currentPage === 'dashboard') loadDashboard();
        else if (state.currentPage === 'payments') loadPayments();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    // Scanner page events
    document.querySelectorAll('#scan-mode-group .mode-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('#scan-mode-group .mode-btn').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        state.scanMode = btn.dataset.mode;
        $('manual-scan-input').focus();
      });
    });

    $('manual-scan-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const input = $('manual-scan-input');
      const val = input.value.trim();
      if (!val) return;
      input.value = '';
      input.focus();
      await processScanCode(val, val.startsWith('RAYYFIT|') ? 'scanner' : 'manual');
    });

    $('btn-start-camera').addEventListener('click', startScannerCameraUI);
    $('btn-stop-camera').addEventListener('click', stopScannerCameraUI);
    $('camera-select').addEventListener('change', () => {
      if (RayyScanner.isRunning()) startScannerCameraUI();
    });

    // Attendance & Payments filters
    $('btn-att-filter').addEventListener('click', loadAttendance);
    $('btn-att-export').addEventListener('click', () => {
      const logs = state._lastAttendanceLogs || [];
      downloadCsv(
        `absensi-rayyfitness-${todayIso()}.csv`,
        ['ID Member', 'Nama', 'Paket', 'Jam Masuk', 'Jam Keluar', 'Durasi (menit)', 'Metode', 'Petugas'],
        logs.map((l) => [
          l.member_code,
          l.full_name,
          l.package_name,
          l.check_in_at,
          l.check_out_at || 'Belum Check-Out',
          l.duration_minutes || '',
          l.scan_method,
          l.checked_in_by
        ])
      );
    });

    $('btn-pay-filter').addEventListener('click', loadPayments);
    $('btn-pay-export').addEventListener('click', () => {
      const list = state._lastPayments || [];
      downloadCsv(
        `pembayaran-rayyfitness-${todayIso()}.csv`,
        ['Tanggal', 'ID Member', 'Nama', 'Paket', 'Periode Mulai', 'Periode Akhir', 'Metode', 'Nominal', 'Petugas'],
        list.map((p) => [
          p.payment_date,
          p.member_code,
          p.full_name,
          p.package_name,
          p.period_start,
          p.period_end,
          p.payment_method,
          p.amount,
          p.recorded_by
        ])
      );
    });

    // Settings & Packages & Users
    $('change-password-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await api('/api/auth/change-password', {
          method: 'POST',
          body: JSON.stringify({
            current_password: $('cp-current').value,
            new_password: $('cp-new').value
          })
        });
        $('cp-current').value = '';
        $('cp-new').value = '';
        showToast('Password berhasil diperbarui');
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    $('settings-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const res = await api('/api/settings', {
          method: 'PUT',
          body: JSON.stringify({
            gym_name: $('set-gym-name').value.trim(),
            expiring_threshold_days: $('set-threshold').value,
            gym_tagline: $('set-gym-tagline').value.trim(),
            wa_template_card: $('set-wa-card').value,
            wa_template_reminder: $('set-wa-reminder').value
          })
        });
        state.settings = res.settings;
        $('sidebar-gym-name').textContent = state.settings.gym_name || 'RayyFitness';
        showToast('Pengaturan berhasil disimpan');
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    $('btn-add-package').addEventListener('click', () => {
      $('modal-pkg-title').textContent = 'Tambah Paket Membership';
      $('pf-id').value = '';
      $('pf-name').value = '';
      $('pf-days').value = '30';
      $('pf-price').value = '175000';
      $('pf-desc').value = '';
      openModal('modal-package');
    });

    $('package-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const id = $('pf-id').value;
      const body = {
        name: $('pf-name').value.trim(),
        duration_days: Number($('pf-days').value),
        price: Number($('pf-price').value),
        description: $('pf-desc').value.trim()
      };
      try {
        if (id) {
          await api(`/api/packages/${id}`, { method: 'PUT', body: JSON.stringify(body) });
          showToast('Paket diperbarui');
        } else {
          await api('/api/packages', { method: 'POST', body: JSON.stringify(body) });
          showToast('Paket baru ditambahkan');
        }
        closeModal('modal-package');
        loadSettingsPage();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    $('btn-add-user').addEventListener('click', () => {
      $('uf-username').value = '';
      $('uf-name').value = '';
      $('uf-password').value = '';
      $('uf-role').value = 'resepsionis';
      openModal('modal-user');
    });

    $('user-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await api('/api/users', {
          method: 'POST',
          body: JSON.stringify({
            username: $('uf-username').value.trim(),
            full_name: $('uf-name').value.trim(),
            role: $('uf-role').value,
            password: $('uf-password').value
          })
        });
        showToast('Akun petugas baru dibuat');
        closeModal('modal-user');
        loadSettingsPage();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    // Global delegated clicks
    document.body.addEventListener('click', async (e) => {
      const target = e.target.closest('button');
      if (!target) return;

      if (target.dataset.openCard) {
        openCardModal(target.dataset.openCard);
      } else if (target.dataset.openRenew) {
        openRenewModal(target.dataset.openRenew);
      } else if (target.dataset.openDetail) {
        openDetailModal(target.dataset.openDetail);
      } else if (target.dataset.editMember) {
        const res = await api(`/api/members/${target.dataset.editMember}`);
        openMemberModal(res.member);
      } else if (target.dataset.waRemind) {
        const res = await api(`/api/members/${target.dataset.waRemind}`);
        sendReminderWhatsApp(res.member);
      } else if (target.dataset.manualCheckout) {
        await api(`/api/attendance/checkout/${target.dataset.manualCheckout}`, { method: 'POST' });
        showToast('Member berhasil di-check-out');
        if (state.currentPage === 'dashboard') loadDashboard();
        else if (state.currentPage === 'attendance') loadAttendance();
      } else if (target.dataset.editPkg) {
        const pkg = state.packages.find((p) => p.id === Number(target.dataset.editPkg));
        if (!pkg) return;
        $('modal-pkg-title').textContent = 'Edit Paket Membership';
        $('pf-id').value = pkg.id;
        $('pf-name').value = pkg.name;
        $('pf-days').value = pkg.duration_days;
        $('pf-price').value = pkg.price;
        $('pf-desc').value = pkg.description || '';
        openModal('modal-package');
      } else if (target.dataset.togglePkg) {
        const pkg = state.packages.find((p) => p.id === Number(target.dataset.togglePkg));
        if (!pkg) return;
        await api(`/api/packages/${pkg.id}`, {
          method: 'PUT',
          body: JSON.stringify({ is_active: !pkg.is_active })
        });
        showToast('Status paket diperbarui');
        loadSettingsPage();
      } else if (target.dataset.toggleUser) {
        const isActive = target.dataset.active === '1';
        await api(`/api/users/${target.dataset.toggleUser}`, {
          method: 'PUT',
          body: JSON.stringify({ is_active: !isActive })
        });
        showToast('Status petugas diperbarui');
        loadSettingsPage();
      }
    });
  }

  bindEvents();
  initSession();
})();
