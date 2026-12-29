import type { OrderReceiptData } from '../types.ts';

function bdt(amount: number): string {
  const num = Math.round(Number(amount) || 0);
  return `৳${num.toLocaleString('en-US')}`;
}

function loadImageSafe(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const clean = String(src || '').trim();
    if (!clean) {
      resolve(null);
      return;
    }
    const img = new Image();
    img.crossOrigin = 'anonymous';
    const timer = setTimeout(() => resolve(null), 2500);
    img.onload = () => {
      clearTimeout(timer);
      resolve(img);
    };
    img.onerror = () => {
      clearTimeout(timer);
      resolve(null);
    };
    img.src = clean;
  });
}

function wrapTextLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number, maxLines = 2): string[] {
  const words = String(text || '').split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let cur = '';
  for (const word of words) {
    const candidate = cur ? `${cur} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth) {
      cur = candidate;
    } else {
      if (cur) lines.push(cur);
      cur = word;
      if (lines.length >= maxLines - 1) break;
    }
  }
  if (cur && lines.length < maxLines) {
    lines.push(cur);
  }
  return lines.length ? lines : [''];
}

function base64ToUint8Array(base64: string): Uint8Array {
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

function buildPdfFromJpegPages(pages: Array<{ jpegBytes: Uint8Array; widthPx: number; heightPx: number }>): Blob {
  // Standard PDF 1.4 A4 page dimensions in points: 595.28 x 841.89
  const pageWidthPt = 595.28;
  const pageHeightPt = 841.89;
  const encoder = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const offsets: number[] = [0];
  let byteOffset = 0;

  const pushStr = (s: string) => {
    const b = encoder.encode(s);
    chunks.push(b);
    byteOffset += b.byteLength;
  };
  const pushBytes = (b: Uint8Array) => {
    chunks.push(b);
    byteOffset += b.byteLength;
  };

  pushStr('%PDF-1.4\n%\xFF\xFF\xFF\xFF\n');

  // Object numbering:
  // 1 = Catalog
  // 2 = Pages
  // For each page i (0..N-1):
  //   pageObj = 3 + i*3
  //   contentObj = 4 + i*3
  //   imageObj = 5 + i*3
  const pageObjIds: number[] = [];

  // Placeholder until we write sequentially:
  // Let's write objects 1, 2, then 3..N*3+2
  const addObjHeader = (objId: number) => {
    offsets[objId] = byteOffset;
    pushStr(`${objId} 0 obj\n`);
  };

  // Obj 1: Catalog
  addObjHeader(1);
  pushStr('<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');

  for (let i = 0; i < pages.length; i++) {
    pageObjIds.push(3 + i * 3);
  }

  // Obj 2: Pages
  addObjHeader(2);
  pushStr(`<< /Type /Pages /Kids [${pageObjIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pages.length} >>\nendobj\n`);

  for (let i = 0; i < pages.length; i++) {
    const p = pages[i];
    const pageId = 3 + i * 3;
    const contentId = 4 + i * 3;
    const imageId = 5 + i * 3;
    const drawHeightPt = (p.heightPx / p.widthPx) * pageWidthPt;
    const yPt = Math.max(0, pageHeightPt - drawHeightPt);
    const contentStream = `q\n${pageWidthPt.toFixed(2)} 0 0 ${drawHeightPt.toFixed(2)} 0 ${yPt.toFixed(2)} cm\n/Im0 Do\nQ\n`;

    addObjHeader(pageId);
    pushStr(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageWidthPt.toFixed(2)} ${pageHeightPt.toFixed(2)}] /Resources << /XObject << /Im0 ${imageId} 0 R >> >> /Contents ${contentId} 0 R >>\nendobj\n`
    );

    addObjHeader(contentId);
    pushStr(`<< /Length ${contentStream.length} >>\nstream\n${contentStream}endstream\nendobj\n`);

    addObjHeader(imageId);
    pushStr(
      `<< /Type /XObject /Subtype /Image /Width ${p.widthPx} /Height ${p.heightPx} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.jpegBytes.byteLength} >>\nstream\n`
    );
    pushBytes(p.jpegBytes);
    pushStr('\nendstream\nendobj\n');
  }

  const totalObjs = 2 + pages.length * 3;
  const xrefPos = byteOffset;
  pushStr(`xref\n0 ${totalObjs + 1}\n0000000000 65535 f \n`);
  for (let id = 1; id <= totalObjs; id++) {
    const off = offsets[id] ?? 0;
    pushStr(`${String(off).padStart(10, '0')} 00000 n \n`);
  }
  pushStr(`trailer\n<< /Size ${totalObjs + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`);

  const blobParts: BlobPart[] = chunks.map((u8) => u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength) as ArrayBuffer);
  return new Blob(blobParts, { type: 'application/pdf' });
}

function escapePdfText(raw: string): string {
  return String(raw || '')
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

function buildFallbackTextPdf(receipt: OrderReceiptData): Blob {
  const lines = [
    `NEXORA - Bangladesh Multi-Vendor Marketplace`,
    `OFFICIAL ORDER RECEIPT (${receipt.scope === 'seller' ? `SELLER: ${receipt.sellerStoreName || 'Store'}` : 'CUSTOMER'})`,
    `Order Number: ${receipt.orderNumber}   Date: ${String(receipt.createdAt || '').slice(0, 10)}`,
    `Customer: ${receipt.customerName} (${receipt.phone})`,
    `Address: ${receipt.fullAddress}, ${receipt.upazila}, ${receipt.district}, ${receipt.division}`,
    `Payment: ${receipt.paymentMethod.toUpperCase()} | Status: ${receipt.paymentStatus.toUpperCase()}${receipt.transactionId ? ` | TrxID: ${receipt.transactionId}` : ''}`,
    `---------------------------------------------------------------------`,
    ...receipt.items.map(
      (it, idx) =>
        `${idx + 1}. ${it.productName} (${it.variantLabel}) x${it.quantity} | Orig: BDT ${it.originalUnitPrice} | Final: BDT ${it.finalUnitPrice} | Total: BDT ${it.lineTotal}`
    ),
    `---------------------------------------------------------------------`,
    `Original Subtotal: BDT ${receipt.originalSubtotal}`,
    `Product Savings: -BDT ${receipt.productDiscountTotal}`,
    ...(receipt.couponDiscount > 0 ? [`Coupon Discount: -BDT ${receipt.couponDiscount}`] : []),
    ...(receipt.loyaltyDiscount > 0 ? [`Loyalty Discount: -BDT ${receipt.loyaltyDiscount}`] : []),
    `Delivery Charge: BDT ${receipt.deliveryCharge}`,
    `TOTAL PAYABLE: BDT ${receipt.totalPayable}`,
  ];
  const ops = lines
    .map((ln, idx) => `BT /F1 ${idx < 2 ? 12 : 9.5} Tf 40 ${790 - idx * 18} Td (${escapePdfText(ln)}) Tj ET`)
    .join('\n');
  const pdfStr =
    `%PDF-1.4\n` +
    `1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n` +
    `2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n` +
    `3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >> endobj\n` +
    `4 0 obj << /Length ${ops.length} >> stream\n${ops}\nendstream endobj\n` +
    `5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj\n` +
    `trailer << /Root 1 0 R >>\n%%EOF`;
  return new Blob([pdfStr], { type: 'application/pdf' });
}

export async function generateOrderReceiptPdfBlob(receipt: OrderReceiptData): Promise<Blob> {
  if (typeof document === 'undefined') {
    return buildFallbackTextPdf(receipt);
  }

  const W = 1240; // A4 @ 150 DPI width
  const H = 1754; // A4 @ 150 DPI height

  // Preload up to 12 product images concurrently
  const loadedImages = await Promise.all(
    receipt.items.map((item) => loadImageSafe(item.imageUrl))
  );

  // Split items cleanly across pages if > 7 items on page 1
  const FIRST_PAGE_ITEMS = 6;
  const NEXT_PAGE_ITEMS = 10;
  const chunks: Array<{ startIndex: number; count: number; isFirst: boolean; isLast: boolean }> = [];
  if (receipt.items.length <= FIRST_PAGE_ITEMS) {
    chunks.push({ startIndex: 0, count: receipt.items.length, isFirst: true, isLast: true });
  } else {
    chunks.push({ startIndex: 0, count: FIRST_PAGE_ITEMS, isFirst: true, isLast: false });
    let cursor = FIRST_PAGE_ITEMS;
    while (cursor < receipt.items.length) {
      const nextCount = Math.min(NEXT_PAGE_ITEMS, receipt.items.length - cursor);
      const isLast = cursor + nextCount >= receipt.items.length;
      chunks.push({ startIndex: cursor, count: nextCount, isFirst: false, isLast });
      cursor += nextCount;
    }
  }

  const pages: Array<{ jpegBytes: Uint8Array; widthPx: number; heightPx: number }> = [];

  for (let pageIdx = 0; pageIdx < chunks.length; pageIdx++) {
    const chunk = chunks[pageIdx];
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return buildFallbackTextPdf(receipt);
    }

    // White sheet background
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, W, H);

    // Top NEXORA Navy Brand Header
    ctx.fillStyle = '#071B42';
    ctx.fillRect(0, 0, W, chunk.isFirst ? 210 : 120);
    ctx.fillStyle = '#0755E9';
    ctx.fillRect(0, chunk.isFirst ? 210 : 120, W, 8);

    // Brand Title
    ctx.fillStyle = '#FFFFFF';
    ctx.font = 'bold 44px system-ui, -apple-system, Segoe UI, sans-serif';
    ctx.fillText('NEXORA', 64, 78);

    ctx.fillStyle = '#93C5FD';
    ctx.font = '600 18px system-ui, -apple-system, Segoe UI, sans-serif';
    ctx.fillText('BANGLADESH MULTI-VENDOR MARKETPLACE', 64, 110);

    // Receipt Type Badge
    ctx.textAlign = 'right';
    ctx.fillStyle = '#FFFFFF';
    ctx.font = 'bold 28px system-ui, -apple-system, Segoe UI, sans-serif';
    ctx.fillText(
      receipt.scope === 'seller' ? 'SELLER FULFILLMENT RECEIPT' : 'OFFICIAL ORDER RECEIPT',
      W - 64,
      74
    );
    ctx.fillStyle = '#DBEAFE';
    ctx.font = '600 20px monospace';
    ctx.fillText(`Order #${receipt.orderNumber}`, W - 64, 108);

    if (chunk.isFirst) {
      ctx.fillStyle = '#CBD5E1';
      ctx.font = '500 17px system-ui, -apple-system, Segoe UI, sans-serif';
      const dateStr = receipt.createdAt ? new Date(receipt.createdAt).toLocaleString('en-BD') : new Date().toLocaleDateString('en-BD');
      ctx.fillText(`Issued: ${dateStr}`, W - 64, 144);
      if (receipt.scope === 'seller' && receipt.sellerStoreName) {
        ctx.fillStyle = '#60A5FA';
        ctx.font = 'bold 18px system-ui, -apple-system, Segoe UI, sans-serif';
        ctx.fillText(`Store Scope: ${receipt.sellerStoreName} (Seller-Only Items)`, W - 64, 176);
      } else {
        ctx.fillStyle = '#93C5FD';
        ctx.font = '600 17px system-ui, -apple-system, Segoe UI, sans-serif';
        ctx.fillText('Dhaka, Bangladesh · Verified Marketplace Transaction', W - 64, 176);
      }
    }
    ctx.textAlign = 'left';

    let y = chunk.isFirst ? 258 : 168;

    if (chunk.isFirst) {
      // Two info cards: Customer & Shipping | Payment & Dispatch
      const cardW = 542;
      const cardH = 215;

      // Left Card: Customer Details
      ctx.fillStyle = '#F8FAFC';
      ctx.strokeStyle = '#CBD5E1';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect(64, y, cardW, cardH, 16);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#0755E9';
      ctx.font = 'bold 15px system-ui, sans-serif';
      ctx.fillText('CUSTOMER & DELIVERY ADDRESS', 88, y + 36);

      ctx.fillStyle = '#0F172A';
      ctx.font = 'bold 24px system-ui, sans-serif';
      ctx.fillText(receipt.customerName || 'Customer', 88, y + 72);

      ctx.fillStyle = '#1E3A8A';
      ctx.font = '600 19px monospace';
      ctx.fillText(receipt.phone || '-', 88, y + 104);

      ctx.fillStyle = '#475569';
      ctx.font = '500 17px system-ui, sans-serif';
      const addrFull = [receipt.fullAddress, receipt.upazila, receipt.district, receipt.division]
        .filter(Boolean)
        .join(', ');
      const addrLines = wrapTextLines(ctx, addrFull || 'Bangladesh', cardW - 48, 3);
      addrLines.forEach((ln, idx) => {
        ctx.fillText(ln, 88, y + 136 + idx * 24);
      });

      // Right Card: Payment & Order Status
      const rightX = 634;
      ctx.fillStyle = '#F8FAFC';
      ctx.strokeStyle = '#CBD5E1';
      ctx.beginPath();
      ctx.roundRect(rightX, y, cardW, cardH, 16);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#0755E9';
      ctx.font = 'bold 15px system-ui, sans-serif';
      ctx.fillText('PAYMENT & ORDER STATUS', rightX + 24, y + 36);

      const metaRows: Array<[string, string]> = [
        ['Payment Method', receipt.paymentMethod.toUpperCase()],
        ['Payment Status', receipt.paymentStatus.replace(/_/g, ' ').toUpperCase()],
        ['Order Status', receipt.orderStatus.replace(/_/g, ' ').toUpperCase()],
        ['Transaction ID', receipt.transactionId || (receipt.paymentMethod === 'cod' ? 'Cash on Delivery' : 'N/A')],
        ['Courier', receipt.courierName || receipt.trackingNumber || 'Standard Dispatch'],
      ];
      metaRows.forEach(([label, val], i) => {
        const ry = y + 72 + i * 29;
        ctx.fillStyle = '#64748B';
        ctx.font = '500 17px system-ui, sans-serif';
        ctx.fillText(label, rightX + 24, ry);
        ctx.textAlign = 'right';
        ctx.fillStyle = '#0F172A';
        ctx.font = 'bold 17px system-ui, sans-serif';
        ctx.fillText(val.slice(0, 28), rightX + cardW - 24, ry);
        ctx.textAlign = 'left';
      });

      y += cardH + 34;
    }

    // Table Header
    ctx.fillStyle = '#071B42';
    ctx.beginPath();
    ctx.roundRect(64, y, W - 128, 52, 10);
    ctx.fill();

    ctx.fillStyle = '#FFFFFF';
    ctx.font = 'bold 16px system-ui, sans-serif';
    ctx.fillText('ITEM & PRODUCT', 88, y + 32);
    ctx.textAlign = 'center';
    ctx.fillText('QTY', 690, y + 32);
    ctx.textAlign = 'right';
    ctx.fillText('ORIG PRICE', 835, y + 32);
    ctx.fillText('DISCOUNT', 980, y + 32);
    ctx.fillText('FINAL TOTAL', W - 88, y + 32);
    ctx.textAlign = 'left';
    y += 62;

    // Table Rows
    for (let k = 0; k < chunk.count; k++) {
      const idx = chunk.startIndex + k;
      const item = receipt.items[idx];
      const img = loadedImages[idx];
      const rowH = 104;

      ctx.fillStyle = k % 2 === 0 ? '#FFFFFF' : '#F8FAFC';
      ctx.strokeStyle = '#E2E8F0';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.roundRect(64, y, W - 128, rowH - 8, 10);
      ctx.fill();
      ctx.stroke();

      // Thumbnail
      const thumbX = 82;
      const thumbY = y + 12;
      const thumbSize = 72;
      ctx.fillStyle = '#EFF6FF';
      ctx.beginPath();
      ctx.roundRect(thumbX, thumbY, thumbSize, thumbSize, 10);
      ctx.fill();
      if (img) {
        ctx.save();
        ctx.beginPath();
        ctx.roundRect(thumbX, thumbY, thumbSize, thumbSize, 10);
        ctx.clip();
        ctx.drawImage(img, thumbX, thumbY, thumbSize, thumbSize);
        ctx.restore();
      } else {
        ctx.fillStyle = '#1D4ED8';
        ctx.font = 'bold 20px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('NX', thumbX + thumbSize / 2, thumbY + 43);
        ctx.textAlign = 'left';
      }

      // Product title + variant + seller
      ctx.fillStyle = '#0F172A';
      ctx.font = 'bold 19px system-ui, sans-serif';
      const titleLines = wrapTextLines(ctx, item.productName, 440, 2);
      titleLines.forEach((ln, li) => {
        ctx.fillText(ln, 174, y + 34 + li * 23);
      });
      ctx.fillStyle = '#64748B';
      ctx.font = '500 15px system-ui, sans-serif';
      ctx.fillText(
        `${item.variantLabel || 'Standard'} · Store: ${item.storeName}`,
        174,
        y + 82
      );

      // Quantity
      ctx.textAlign = 'center';
      ctx.fillStyle = '#0F172A';
      ctx.font = 'bold 19px system-ui, sans-serif';
      ctx.fillText(String(item.quantity), 690, y + 54);

      // Original unit price
      ctx.textAlign = 'right';
      ctx.fillStyle = '#475569';
      ctx.font = '600 18px system-ui, sans-serif';
      ctx.fillText(bdt(item.originalUnitPrice), 835, y + 54);

      // Discount
      ctx.fillStyle = item.discountAmount > 0 ? '#059669' : '#94A3B8';
      ctx.font = '600 17px system-ui, sans-serif';
      ctx.fillText(
        item.discountAmount > 0
          ? `-${bdt(item.discountAmount)} (${item.discountPercent}%)`
          : '—',
        980,
        y + 54
      );

      // Final line total + unit price subtitle
      ctx.fillStyle = '#071B42';
      ctx.font = 'bold 21px system-ui, sans-serif';
      ctx.fillText(bdt(item.lineTotal), W - 88, y + 48);
      ctx.fillStyle = '#64748B';
      ctx.font = '500 14px system-ui, sans-serif';
      ctx.fillText(`${bdt(item.finalUnitPrice)} / unit`, W - 88, y + 74);
      ctx.textAlign = 'left';

      y += rowH;
    }

    // Totals & Summary on Last Page
    if (chunk.isLast) {
      y += 22;
      const boxW = 480;
      const boxX = W - 64 - boxW;
      const summaryLines: Array<{ label: string; value: string; accent?: string; bold?: boolean }> = [
        { label: 'Original Items Total', value: bdt(receipt.originalSubtotal) },
      ];
      if (receipt.productDiscountTotal > 0) {
        summaryLines.push({
          label: 'Product Discount',
          value: `-${bdt(receipt.productDiscountTotal)}`,
          accent: '#059669',
        });
      }
      if (receipt.couponDiscount > 0) {
        summaryLines.push({
          label: 'Coupon Discount',
          value: `-${bdt(receipt.couponDiscount)}`,
          accent: '#059669',
        });
      }
      if (receipt.loyaltyDiscount > 0) {
        summaryLines.push({
          label: 'Loyalty Points Discount',
          value: `-${bdt(receipt.loyaltyDiscount)}`,
          accent: '#059669',
        });
      }
      summaryLines.push({
        label: receipt.scope === 'seller' ? 'Delivery Charge (Order Level)' : 'Delivery Charge',
        value: receipt.scope === 'seller' ? 'Handled at Order Level' : bdt(receipt.deliveryCharge),
      });

      const boxH = 110 + summaryLines.length * 36;
      ctx.fillStyle = '#F8FAFC';
      ctx.strokeStyle = '#BFDBFE';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect(boxX, y, boxW, boxH, 16);
      ctx.fill();
      ctx.stroke();

      summaryLines.forEach((row, idx) => {
        const ry = y + 40 + idx * 36;
        ctx.fillStyle = '#475569';
        ctx.font = '600 18px system-ui, sans-serif';
        ctx.fillText(row.label, boxX + 26, ry);
        ctx.textAlign = 'right';
        ctx.fillStyle = row.accent || '#0F172A';
        ctx.font = 'bold 18px system-ui, sans-serif';
        ctx.fillText(row.value, boxX + boxW - 26, ry);
        ctx.textAlign = 'left';
      });

      const totalY = y + 52 + summaryLines.length * 36;
      ctx.strokeStyle = '#CBD5E1';
      ctx.beginPath();
      ctx.moveTo(boxX + 24, totalY - 26);
      ctx.lineTo(boxX + boxW - 24, totalY - 26);
      ctx.stroke();

      ctx.fillStyle = '#071B42';
      ctx.font = 'bold 23px system-ui, sans-serif';
      ctx.fillText(receipt.scope === 'seller' ? 'SELLER NET PAYABLE' : 'TOTAL PAYABLE', boxX + 26, totalY + 12);
      ctx.textAlign = 'right';
      ctx.fillStyle = '#0755E9';
      ctx.font = 'bold 28px system-ui, sans-serif';
      ctx.fillText(bdt(receipt.totalPayable), boxX + boxW - 26, totalY + 12);
      ctx.textAlign = 'left';

      // Verification stamp on left of totals
      ctx.fillStyle = '#EFF6FF';
      ctx.strokeStyle = '#93C5FD';
      ctx.beginPath();
      ctx.roundRect(64, y, 590, boxH, 16);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#071B42';
      ctx.font = 'bold 20px system-ui, sans-serif';
      ctx.fillText('NEXORA VERIFIED TRANSACTION RECEIPT', 92, y + 48);
      ctx.fillStyle = '#334155';
      ctx.font = '500 17px system-ui, sans-serif';
      const noteText =
        receipt.scope === 'seller'
          ? 'This fulfillment receipt includes ONLY products belonging to your store. Multi-vendor privacy protection is active.'
          : 'Thank you for shopping on NEXORA. Keep this receipt for delivery verification, warranty support, and return requests.';
      wrapTextLines(ctx, noteText, 534, 3).forEach((ln, li) => {
        ctx.fillText(ln, 92, y + 86 + li * 26);
      });
    }

    // Footer bar
    ctx.fillStyle = '#94A3B8';
    ctx.font = '500 15px system-ui, sans-serif';
    ctx.fillText(
      `NEXORA Bangladesh · Order #${receipt.orderNumber} · Page ${pageIdx + 1} of ${chunks.length}`,
      64,
      H - 42
    );

    const dataUrl = canvas.toDataURL('image/jpeg', 0.92);
    const b64 = dataUrl.split(',')[1] || '';
    if (!b64) {
      return buildFallbackTextPdf(receipt);
    }
    pages.push({
      jpegBytes: base64ToUint8Array(b64),
      widthPx: W,
      heightPx: H,
    });
  }

  return buildPdfFromJpegPages(pages);
}

export async function downloadOrderReceiptPdf(receipt: OrderReceiptData): Promise<void> {
  const blob = await generateOrderReceiptPdfBlob(receipt);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const suffix = receipt.scope === 'seller' ? '-seller' : '';
  a.href = url;
  a.download = `NEXORA-Receipt-${receipt.orderNumber}${suffix}.pdf`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
