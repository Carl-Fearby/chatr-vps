import 'dotenv/config';

export function escapeEmailHtml(value: string): string {
  return String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// Keep the solid colour for clients without gradients or embedded styles.
function surface(color: string): string {
  return `background-color:${color};background-image:linear-gradient(${color},${color});`;
}

export function emailButton(url: string, label: string): string {
  return `<a href="${escapeEmailHtml(url)}" style="display:inline-block;${surface('#38f0e4')}color:#06152d;-webkit-text-fill-color:#06152d;padding:12px 24px;border-radius:8px;font-weight:700;text-decoration:none">${label}</a>`;
}

export function emailCode(code: string): string {
  return `<div class="code-box" style="${surface('#06152d')}color:#38f0e4;-webkit-text-fill-color:#38f0e4;border:1px solid #427498;border-radius:8px;padding:12px;margin:18px 0;font-size:26px;font-weight:700;letter-spacing:4px;white-space:nowrap">${escapeEmailHtml(code)}</div>`;
}

export function emailNotice(text: string): string {
  return `<div style="${surface('#14335a')}color:#f1f6ff;border-left:4px solid #38f0e4;padding:12px 16px;margin:20px 0;text-align:left">
    <strong>Security Notice</strong><br>${text}
  </div>`;
}

export function emailLayout(title: string, content: string, footer = ''): string {
  const logo = process.env.EMAIL_LOGO_URL || 'https://chatr-app.online/images/logo-horizontal.png';
  const brand = process.env.MAIL_FROM_NAME || 'Chatr';
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="color-scheme" content="dark">
  <meta name="supported-color-schemes" content="dark">
  <style>
    :root { color-scheme: dark; supported-color-schemes: dark; }
    body { margin:0; background-color:#06152d; color:#f1f6ff; }
    a[x-apple-data-detectors] { color:inherit !important; text-decoration:none !important; }
    @media (prefers-color-scheme: dark) {
      .mail-page { background-color:#06152d !important; }
      .mail-card { background-color:#0c2445 !important; color:#f1f6ff !important; }
    }
  </style>
</head>
<body>
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" bgcolor="#06152d" class="mail-page" style="${surface('#06152d')}">
    <tr><td align="center" style="padding:16px 10px">
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px">
        <tr><td class="mail-card" align="center" bgcolor="#0c2445"
          style="${surface('#0c2445')}color:#f1f6ff;border:1px solid #24496b;border-radius:14px;padding:24px 18px;font:16px/1.55 Arial,Helvetica,sans-serif;overflow-wrap:anywhere">
          <img src="${escapeEmailHtml(logo)}" alt="${escapeEmailHtml(brand)}" width="220" style="display:block;margin:0 auto;max-width:100%;height:auto">
          <h1 style="color:#f1f6ff;font-size:24px;line-height:1.25;margin:20px 0">${escapeEmailHtml(title)}</h1>
          ${content}
          ${footer ? `<div style="margin-top:24px;color:#c4d9f2;font-size:14px">${footer}</div>` : ''}
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;
}
