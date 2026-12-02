window.RayyCard = (() => {
  function loadImage(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => resolve(img);
      img.onerror = reject;
      img.src = src;
    });
  }

  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function formatIndoDate(dateStr) {
    if (!dateStr) return '-';
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
    const [y, m, d] = dateStr.split('-').map(Number);
    if (!y || !m || !d) return dateStr;
    return `${String(d).padStart(2, '0')} ${months[m - 1]} ${y}`;
  }

  function getInitials(name) {
    const parts = String(name || 'RF').trim().split(/\s+/);
    return parts.slice(0, 2).map((p) => p[0]?.toUpperCase() || '').join('') || 'RF';
  }

  async function renderCard(canvas, member, qrDataUrl, settings = {}) {
    const ctx = canvas.getContext('2d');
    const W = canvas.width;
    const H = canvas.height;
    ctx.clearRect(0, 0, W, H);

    // Card outer rounded clip
    ctx.save();
    roundRect(ctx, 0, 0, W, H, 34);
    ctx.clip();

    // Base dark athletic gradient
    const bgGrad = ctx.createLinearGradient(0, 0, W, H);
    bgGrad.addColorStop(0, '#0D141C');
    bgGrad.addColorStop(0.55, '#111D2B');
    bgGrad.addColorStop(1, '#0A1016');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, W, H);

    // Glow accents
    const limeGlow = ctx.createRadialGradient(W * 0.85, H * 0.15, 20, W * 0.85, H * 0.15, 420);
    limeGlow.addColorStop(0, 'rgba(163, 230, 53, 0.24)');
    limeGlow.addColorStop(1, 'rgba(163, 230, 53, 0)');
    ctx.fillStyle = limeGlow;
    ctx.fillRect(0, 0, W, H);

    const cyanGlow = ctx.createRadialGradient(W * 0.12, H * 0.92, 10, W * 0.12, H * 0.92, 340);
    cyanGlow.addColorStop(0, 'rgba(56, 189, 248, 0.14)');
    cyanGlow.addColorStop(1, 'rgba(56, 189, 248, 0)');
    ctx.fillStyle = cyanGlow;
    ctx.fillRect(0, 0, W, H);

    // Diagonal athletic stripes
    ctx.fillStyle = 'rgba(255, 255, 255, 0.025)';
    for (let i = -2; i < 8; i++) {
      ctx.beginPath();
      ctx.moveTo(i * 180, 0);
      ctx.lineTo(i * 180 + 70, 0);
      ctx.lineTo(i * 180 - 140, H);
      ctx.lineTo(i * 180 - 210, H);
      ctx.closePath();
      ctx.fill();
    }

    // Top lime bar
    ctx.fillStyle = '#A3E635';
    ctx.fillRect(0, 0, W, 10);

    // Header: Logo badge + Gym Name
    const gymName = settings.gym_name || 'RayyFitness';
    const gymTagline = settings.gym_tagline || 'STRONG EVERYDAY • DIGITAL MEMBERSHIP';

    roundRect(ctx, 48, 44, 68, 68, 18);
    const badgeGrad = ctx.createLinearGradient(48, 44, 116, 112);
    badgeGrad.addColorStop(0, '#A3E635');
    badgeGrad.addColorStop(1, '#22C55E');
    ctx.fillStyle = badgeGrad;
    ctx.fill();

    ctx.fillStyle = '#09110A';
    ctx.font = '900 30px "Segoe UI", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('RF', 82, 79);

    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = '#F8FAFC';
    ctx.font = '800 34px "Segoe UI", system-ui, sans-serif';
    ctx.fillText(gymName.toUpperCase(), 134, 76);

    ctx.fillStyle = '#A3E635';
    ctx.font = '700 15px "Segoe UI", system-ui, sans-serif';
    ctx.fillText(gymTagline.toUpperCase(), 134, 102);

    // Status pill top-right
    const statusMap = {
      active: { label: 'MEMBER AKTIF', bg: 'rgba(16, 185, 129, 0.2)', border: '#10B981', text: '#34D399' },
      expiring: { label: 'SEGERA HABIS', bg: 'rgba(245, 158, 11, 0.2)', border: '#F59E0B', text: '#FBBF24' },
      expired: { label: 'EXPIRED', bg: 'rgba(244, 63, 94, 0.22)', border: '#F43F5E', text: '#FB7185' },
      inactive: { label: 'NONAKTIF', bg: 'rgba(148, 163, 184, 0.2)', border: '#94A3B8', text: '#CBD5E1' }
    };
    const st = statusMap[member.effective_status] || statusMap.active;
    roundRect(ctx, W - 246, 48, 198, 42, 21);
    ctx.fillStyle = st.bg;
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = st.border;
    ctx.stroke();

    ctx.fillStyle = st.text;
    ctx.font = '800 16px "Segoe UI", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(st.label, W - 147, 75);

    // Divider line
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.1)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(48, 136);
    ctx.lineTo(W - 48, 136);
    ctx.stroke();

    // Left photo box
    const photoX = 48;
    const photoY = 170;
    const photoSize = 188;

    ctx.save();
    roundRect(ctx, photoX, photoY, photoSize, photoSize, 26);
    ctx.fillStyle = '#182433';
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(163, 230, 53, 0.65)';
    ctx.stroke();
    ctx.clip();

    let photoDrawn = false;
    if (member.photo_path) {
      try {
        const photoImg = await loadImage(member.photo_path);
        const scale = Math.max(photoSize / photoImg.width, photoSize / photoImg.height);
        const dw = photoImg.width * scale;
        const dh = photoImg.height * scale;
        ctx.drawImage(photoImg, photoX + (photoSize - dw) / 2, photoY + (photoSize - dh) / 2, dw, dh);
        photoDrawn = true;
      } catch {
        photoDrawn = false;
      }
    }
    if (!photoDrawn) {
      ctx.fillStyle = '#1E2D3F';
      ctx.fillRect(photoX, photoY, photoSize, photoSize);
      ctx.fillStyle = '#A3E635';
      ctx.font = '800 62px "Segoe UI", system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(getInitials(member.full_name), photoX + photoSize / 2, photoY + photoSize / 2);
    }
    ctx.restore();

    // Member Info middle column
    const infoX = 266;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';

    ctx.fillStyle = '#94A3B8';
    ctx.font = '700 15px "Segoe UI", system-ui, sans-serif';
    ctx.fillText('NAMA MEMBER', infoX, 190);

    ctx.fillStyle = '#FFFFFF';
    let nameFontSize = 36;
    ctx.font = `800 ${nameFontSize}px "Segoe UI", system-ui, sans-serif`;
    while (ctx.measureText(member.full_name).width > 420 && nameFontSize > 22) {
      nameFontSize -= 2;
      ctx.font = `800 ${nameFontSize}px "Segoe UI", system-ui, sans-serif`;
    }
    ctx.fillText(member.full_name, infoX, 230);

    // ID & Package boxes
    ctx.fillStyle = '#94A3B8';
    ctx.font = '700 14px "Segoe UI", system-ui, sans-serif';
    ctx.fillText('ID MEMBER', infoX, 282);
    ctx.fillStyle = '#A3E635';
    ctx.font = '800 28px Consolas, monospace';
    ctx.fillText(member.member_code, infoX, 316);

    ctx.fillStyle = '#94A3B8';
    ctx.font = '700 14px "Segoe UI", system-ui, sans-serif';
    ctx.fillText('PAKET MEMBERSHIP', infoX, 368);
    ctx.fillStyle = '#F8FAFC';
    ctx.font = '700 22px "Segoe UI", system-ui, sans-serif';
    ctx.fillText(member.package_name, infoX, 398);

    // Validity box bottom-left
    roundRect(ctx, 48, 434, 636, 128, 20);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.04)';
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.09)';
    ctx.stroke();

    ctx.fillStyle = '#94A3B8';
    ctx.font = '700 14px "Segoe UI", system-ui, sans-serif';
    ctx.fillText('MULAI BERLAKU', 76, 470);
    ctx.fillStyle = '#E2E8F0';
    ctx.font = '800 24px "Segoe UI", system-ui, sans-serif';
    ctx.fillText(formatIndoDate(member.start_date), 76, 506);

    ctx.fillStyle = '#94A3B8';
    ctx.font = '700 14px "Segoe UI", system-ui, sans-serif';
    ctx.fillText('BERLAKU SAMPAI', 376, 470);
    ctx.fillStyle = member.effective_status === 'expired' ? '#FB7185' : '#A3E635';
    ctx.font = '800 26px "Segoe UI", system-ui, sans-serif';
    ctx.fillText(formatIndoDate(member.end_date), 376, 506);

    // Right QR Panel
    const qrPanelX = 716;
    const qrPanelY = 170;
    const qrPanelW = 286;
    const qrPanelH = 392;

    roundRect(ctx, qrPanelX, qrPanelY, qrPanelW, qrPanelH, 24);
    ctx.fillStyle = '#FFFFFF';
    ctx.fill();

    if (qrDataUrl) {
      const qrImg = await loadImage(qrDataUrl);
      ctx.drawImage(qrImg, qrPanelX + 23, qrPanelY + 22, 240, 240);
    }

    ctx.fillStyle = '#0F172A';
    ctx.textAlign = 'center';
    ctx.font = '800 18px "Segoe UI", system-ui, sans-serif';
    ctx.fillText('SCAN UNTUK CHECK-IN', qrPanelX + qrPanelW / 2, qrPanelY + 296);

    ctx.fillStyle = '#475569';
    ctx.font = '600 14px "Segoe UI", system-ui, sans-serif';
    ctx.fillText('& CHECK-OUT LATIHAN', qrPanelX + qrPanelW / 2, qrPanelY + 320);

    roundRect(ctx, qrPanelX + 34, qrPanelY + 338, qrPanelW - 68, 36, 10);
    ctx.fillStyle = '#F1F5F9';
    ctx.fill();
    ctx.fillStyle = '#0F172A';
    ctx.font = '700 15px Consolas, monospace';
    ctx.fillText(member.member_code, qrPanelX + qrPanelW / 2, qrPanelY + 362);

    // Bottom footer note
    ctx.textAlign = 'left';
    ctx.fillStyle = '#64748B';
    ctx.font = '600 14px "Segoe UI", system-ui, sans-serif';
    ctx.fillText('Tunjukkan kartu digital ini kepada Penjaga saat masuk dan keluar gym.', 48, 608);

    ctx.textAlign = 'right';
    ctx.fillStyle = '#94A3B8';
    ctx.font = '700 14px "Segoe UI", system-ui, sans-serif';
    ctx.fillText(`WA: +${member.phone_wa}`, W - 48, 608);

    ctx.restore();
  }

  function formatWhatsAppTemplate(template, member) {
    let expiryStatus = 'akan berakhir';
    if (member.days_left < 0) {
      expiryStatus = `telah berakhir (${Math.abs(member.days_left)} hari lalu)`;
    } else if (member.days_left === 0) {
      expiryStatus = 'berakhir HARI INI';
    } else {
      expiryStatus = `tinggal ${member.days_left} hari lagi dan akan berakhir`;
    }

    return String(template || '')
      .replaceAll('{name}', member.full_name)
      .replaceAll('{member_code}', member.member_code)
      .replaceAll('{package_name}', member.package_name)
      .replaceAll('{start_date}', formatIndoDate(member.start_date))
      .replaceAll('{end_date}', formatIndoDate(member.end_date))
      .replaceAll('{expiry_status}', expiryStatus);
  }

  function downloadCanvasPng(canvas, filename) {
    const link = document.createElement('a');
    link.download = filename;
    link.href = canvas.toDataURL('image/png');
    link.click();
  }

  async function copyCanvasToClipboard(canvas) {
    if (!navigator.clipboard || typeof ClipboardItem === 'undefined') {
      return false;
    }
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
    if (!blob) return false;
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
    return true;
  }

  function openWhatsApp(phoneWa, message) {
    const cleanPhone = String(phoneWa || '').replace(/\D/g, '');
    const url = `https://wa.me/${cleanPhone}?text=${encodeURIComponent(message || '')}`;
    window.open(url, '_blank', 'noopener,noreferrer');
  }

  return {
    renderCard,
    formatIndoDate,
    formatWhatsAppTemplate,
    downloadCanvasPng,
    copyCanvasToClipboard,
    openWhatsApp
  };
})();
