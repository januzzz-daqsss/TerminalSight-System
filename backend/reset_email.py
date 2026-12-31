"""Branded TerminalSight password-reset email: plain text plus responsive HTML.

Only builds the message. Sending, timeout and error handling stay in backend/server.py.
The logo is styled text (no image file exists), so nothing is downloaded when the email opens.
Inline styles and tables are used because most email clients ignore <style> blocks and flexbox.
"""
from email.mime.multipart import MIMEMultipart
from email.mime.text import MIMEText
from html import escape

EMERALD = '#059669'
EMERALD_DARK = '#047857'
AMBER = '#f59e0b'
SLATE = '#0f172a'


def reset_text(code, minutes):
    return (
        'TerminalSight - Password reset\n'
        'Panabo City Bus Terminal admin console\n\n'
        f'Your password reset code is: {code}\n\n'
        f'This code expires in {minutes} minutes and can be used once.\n\n'
        'How to use it:\n'
        '1. Return to the TerminalSight sign-in page where you requested the reset.\n'
        '2. Enter this 6-digit code.\n'
        '3. Choose a new password: at least 12 characters with upper- and lower-case letters, a number and a symbol.\n\n'
        'Did not request this? Ignore this email; your password stays the same. '
        'Never share this code. TerminalSight staff will never ask for it.\n'
    )


def reset_html(code, minutes):
    code = escape(str(code))
    digits = ''.join(
        f'<td style="padding:0 3px;"><div style="width:40px;height:52px;line-height:52px;border-radius:8px;'
        f'background:#ecfdf5;border:2px solid {EMERALD};color:{SLATE};font:700 26px/52px Consolas,Menlo,monospace;'
        f'text-align:center;">{digit}</div></td>' for digit in code)
    return f'''<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light"><title>TerminalSight password reset</title></head>
<body style="margin:0;padding:0;background:#f1f5f9;">
<div style="display:none;max-height:0;overflow:hidden;">Your TerminalSight reset code expires in {minutes} minutes.</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f1f5f9;padding:24px 12px;">
<tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"
       style="max-width:520px;background:#ffffff;border-radius:16px;overflow:hidden;border:1px solid #e2e8f0;
              font-family:Segoe UI,Helvetica,Arial,sans-serif;color:#334155;">
  <tr><td style="background:{SLATE};padding:22px 28px;border-bottom:4px solid {AMBER};">
    <table role="presentation" cellpadding="0" cellspacing="0"><tr>
      <td style="width:40px;height:40px;border-radius:10px;background:{EMERALD};color:#ffffff;
                 font:800 16px/40px Segoe UI,Helvetica,Arial,sans-serif;text-align:center;">TS</td>
      <td style="padding-left:12px;">
        <div style="color:#ffffff;font:700 18px/1.2 Segoe UI,Helvetica,Arial,sans-serif;">TerminalSight</div>
        <div style="color:#94a3b8;font:600 10px/1.6 Segoe UI,Helvetica,Arial,sans-serif;letter-spacing:2px;text-transform:uppercase;">Admin Console</div>
      </td></tr></table>
  </td></tr>
  <tr><td style="padding:28px;">
    <h1 style="margin:0 0 8px;color:{SLATE};font-size:20px;">Reset your password</h1>
    <p style="margin:0 0 20px;font-size:14px;line-height:1.6;">We received a request to reset the administrator password
      for the Panabo City Bus Terminal console. Enter this code on the sign-in page:</p>
    <table role="presentation" cellpadding="0" cellspacing="0" align="center" style="margin:0 auto 12px;"><tr>{digits}</tr></table>
    <p style="margin:0 0 4px;text-align:center;font-size:12px;color:#64748b;">Code (for copying): <strong style="font-family:Consolas,Menlo,monospace;color:{SLATE};letter-spacing:2px;">{code}</strong></p>
    <p style="margin:16px 0 24px;text-align:center;">
      <span style="display:inline-block;padding:6px 12px;border-radius:999px;background:#fffbeb;border:1px solid #fcd34d;
                   color:#92400e;font-size:13px;font-weight:700;">Expires in {minutes} minutes &middot; single use</span></p>
    <h2 style="margin:0 0 8px;color:{SLATE};font-size:15px;">How to use it</h2>
    <ol style="margin:0 0 20px;padding-left:20px;font-size:14px;line-height:1.7;">
      <li>Return to the TerminalSight sign-in page where you requested the reset.</li>
      <li>Enter the 6-digit code above.</li>
      <li>Choose a new password: at least 12 characters with upper- and lower-case letters, a number and a symbol.</li>
    </ol>
    <p style="margin:0;padding:12px 14px;border-left:4px solid {EMERALD_DARK};background:#f8fafc;font-size:13px;line-height:1.6;">
      <strong>Did not request this?</strong> Ignore this email; your password stays the same.
      Never share this code. TerminalSight staff will never ask for it.</p>
  </td></tr>
  <tr><td style="padding:16px 28px;background:#f8fafc;border-top:1px solid #e2e8f0;font-size:11px;color:#94a3b8;text-align:center;">
    TerminalSight &middot; Panabo City Bus Terminal &middot; Automated message, please do not reply.</td></tr>
</table>
</td></tr></table>
</body></html>'''


def build_reset_email(sender, recipient, code, minutes):
    """multipart/alternative: clients that cannot show HTML display the plain-text part."""
    message = MIMEMultipart('alternative')
    message['Subject'] = f'TerminalSight password reset code (expires in {minutes} minutes)'
    message['From'] = f'TerminalSight <{sender}>'
    message['To'] = recipient
    message.attach(MIMEText(reset_text(code, minutes), 'plain', 'utf-8'))
    message.attach(MIMEText(reset_html(code, minutes), 'html', 'utf-8'))
    return message
