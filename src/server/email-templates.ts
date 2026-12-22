/**
 * The bodies of the app's emails, ported from the Django backend
 * (users/email_templates.py). Each email has an HTML and a plain-text part.
 * Values from outside the code are escaped before they go into the HTML.
 */

export interface EmailBody {
  html: string;
  text: string;
}

const FONT = "font-family:'DM Mono',monospace;";

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function layout(content: string): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Open Papertrade</title>
</head>
<body style="margin:0;padding:0;background-color:#0A0A0B;-webkit-font-smoothing:antialiased;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#0A0A0B;">
<tr><td align="center" style="padding:24px 16px;">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background-color:#0A0A0B;">
${content}
</table>
</td></tr>
</table>
</body>
</html>`;
}

const header = `<tr><td style="background-color:#111113;padding:48px 40px;border-bottom:1px solid #1F1F23;text-align:center;">
<table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 auto;">
<tr>
<td style="vertical-align:middle;"><div style="width:8px;height:8px;background-color:#FF5C00;border-radius:50%;"></div></td>
<td style="padding-left:10px;${FONT}font-size:16px;letter-spacing:3px;color:#FFFFFF;">OPEN</td>
<td style="padding-left:10px;${FONT}font-size:16px;font-weight:700;letter-spacing:3px;color:#FF5C00;">PAPERTRADE</td>
</tr>
</table>
</td></tr>`;

const divider = `<tr><td style="height:1px;background-color:#1F1F23;font-size:0;line-height:0;">&nbsp;</td></tr>`;

function footer(firstLine: string): string {
  return `<tr><td style="padding:32px 40px;text-align:center;">
<p style="margin:0 0 20px 0;${FONT}font-size:11px;color:#4A4A50;">
${firstLine}
</p>
<p style="margin:0;${FONT}font-size:10px;color:#3A3A40;">
&copy; ${new Date().getUTCFullYear()} Open Papertrade. All rights reserved.
</p>
</td></tr>`;
}

function button(label: string, url: string): string {
  return `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 auto;">
<tr><td style="background-color:#FF5C00;border-radius:8px;text-align:center;">
<a href="${escapeHtml(url)}" target="_blank" style="display:inline-block;padding:16px 32px;${FONT}font-size:14px;font-weight:700;letter-spacing:2px;color:#0A0A0B;text-decoration:none;">${label}</a>
</td></tr>
</table>`;
}

function altLink(url: string): string {
  const safe = escapeHtml(url);
  return `<p style="margin:0 0 12px 0;${FONT}font-size:12px;color:#6B6B70;text-align:center;">
Or copy and paste this link into your browser:
</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0">
<tr><td style="background-color:#111113;border:1px solid #2A2A2E;border-radius:6px;padding:14px 16px;">
<a href="${safe}" style="${FONT}font-size:11px;color:#FF5C00;text-decoration:none;word-break:break-all;">${safe}</a>
</td></tr>
</table>`;
}

function expiryNote(text: string): string {
  return `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 auto;">
<tr><td style="background-color:#1A1A1D;border-radius:6px;padding:12px 16px;">
<span style="${FONT}font-size:12px;color:#6B6B70;">&#9201; ${text}</span>
</td></tr>
</table>`;
}

function headline(text: string): string {
  return `<h1 style="margin:0 0 16px 0;${FONT}font-size:28px;font-weight:700;letter-spacing:1px;color:#FFFFFF;">
${text}
</h1>`;
}

function paragraph(text: string): string {
  return `<p style="margin:0 0 32px 0;${FONT}font-size:14px;line-height:1.6;color:#8E8E93;max-width:440px;display:inline-block;">
${text}
</p>`;
}

function icon(entity: string): string {
  return `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 auto 32px auto;">
<tr><td style="width:80px;height:80px;background-color:#1A1A1D;border-radius:40px;text-align:center;vertical-align:middle;font-size:36px;">
${entity}
</td></tr>
</table>`;
}

function bulletList(title: string, items: string[]): string {
  const rows = items
    .map(
      (item, i) => `<tr><td style="padding:0 0 ${i === items.length - 1 ? 0 : 12}px 0;">
<span style="color:#FF5C00;${FONT}font-size:13px;">&bull;</span>
<span style="padding-left:12px;${FONT}font-size:13px;line-height:1.5;color:#8E8E93;">${item}</span>
</td></tr>`,
    )
    .join("\n");
  return `<tr><td style="background-color:#111113;padding:32px 40px;">
<p style="margin:0 0 20px 0;${FONT}font-size:14px;font-weight:600;letter-spacing:1px;color:#FFFFFF;">
${title}
</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0">
${rows}
</table>
</td></tr>`;
}

function linkEmail(opts: {
  iconEntity: string;
  title: string;
  intro: string;
  buttonLabel: string;
  url: string;
  expiry: string;
  listTitle: string;
  list: string[];
  footerLine: string;
}): string {
  const content = `<tr><td style="padding:48px 40px;text-align:center;">
${icon(opts.iconEntity)}
${headline(opts.title)}
${paragraph(opts.intro)}
${button(opts.buttonLabel, opts.url)}
<div style="margin-top:32px;">
${altLink(opts.url)}
</div>
<div style="margin-top:24px;">
${expiryNote(opts.expiry)}
</div>
</td></tr>`;
  return layout(header + content + divider + bulletList(opts.listTitle, opts.list) + divider + footer(opts.footerLine));
}

const VERIFY_FEATURES = [
  "Practice trading with virtual cash",
  "Track market data and performance",
  "Learn strategies risk-free before real investing",
  "Build and monitor your watchlist",
];

export function verificationEmail(url: string): EmailBody {
  const intro =
    "Thanks for signing up for Open Papertrade! Please verify your email address to activate your account and start paper trading.";
  return {
    html: linkEmail({
      iconEntity: "&#9993;",
      title: "Verify Your Email",
      intro,
      buttonLabel: "VERIFY EMAIL ADDRESS",
      url,
      expiry: "This link expires in 24 hours",
      listTitle: "What you can do with Open Papertrade:",
      list: VERIFY_FEATURES,
      footerLine: "Didn&#8217;t request this email? You can safely ignore it.",
    }),
    text: `OPEN PAPERTRADE

Verify Your Email

${intro}

Verify here: ${url}

This link expires in 24 hours.

---

What you can do with Open Papertrade:
${VERIFY_FEATURES.map((f) => `- ${f}`).join("\n")}

---

Didn't request this email? You can safely ignore it.
`,
  };
}

const RESET_NOTES = [
  "If you didn't request this reset, ignore this email",
  "Never share your password or this link with anyone",
  "Use a strong, unique password with letters, numbers, and symbols",
];

export function passwordResetEmail(url: string): EmailBody {
  const intro =
    "We received a request to reset the password for your Open Papertrade account. Click the button below to create a new password.";
  return {
    html: linkEmail({
      iconEntity: "&#128273;",
      title: "Reset Your Password",
      intro,
      buttonLabel: "RESET PASSWORD",
      url,
      expiry: "This link expires in 1 hour",
      listTitle: "Security Notice",
      list: RESET_NOTES.map((n) => n.replace("'", "&#8217;")),
      footerLine: "Didn&#8217;t request this email? You can safely ignore it.",
    }),
    text: `OPEN PAPERTRADE

Reset Your Password

We received a request to reset the password for your Open Papertrade account. Open the link below to create a new password.

Reset here: ${url}

This link expires in 1 hour.

---

Security Notice:
${RESET_NOTES.map((n) => `- ${n}`).join("\n")}
`,
  };
}

/** A price alert fired: `symbol` went `condition` the target; `price` is the last price. Amounts include the currency. */
export function priceAlertEmail(args: {
  symbol: string;
  condition: "above" | "below";
  target: string;
  price: string;
  watchlistUrl: string;
}): EmailBody {
  const direction = args.condition === "above" ? "rose above" : "fell below";
  const symbol = escapeHtml(args.symbol);
  const target = escapeHtml(args.target);
  const price = escapeHtml(args.price);
  const content = `<tr><td style="padding:48px 40px;text-align:center;">
${headline(`${symbol} ${direction} ${target}`)}
${paragraph(
  `Your price alert for ${symbol} was triggered. The last price was ${price}. The alert is now off; turn it back on from your watchlist to watch for the next move.`,
)}
${button("OPEN WATCHLIST", args.watchlistUrl)}
</td></tr>`;
  return {
    html: layout(
      header + content + divider + footer("You get these emails because price alert notifications are on in your settings."),
    ),
    text: `OPEN PAPERTRADE

${args.symbol} ${direction} ${args.target}

Your price alert for ${args.symbol} was triggered. The last price was ${args.price}.
The alert is now off; turn it back on from your watchlist to watch for the next move.

Open your watchlist: ${args.watchlistUrl}

---

You get these emails because price alert notifications are on in your settings.
`,
  };
}
