'use strict';
// Liten SMTP-klient (TLS, port 465) utan externa paket. Används för att mejla
// felrapporter till ägaren. Inställningar läses från .env:
//   SMTP_USER   Gmail-adressen som skickar (t.ex. luckeluckeson@gmail.com)
//   SMTP_PASS   Ett applösenord från Google (inte det vanliga lösenordet)
//   SMTP_HOST   Standard: smtp.gmail.com
//   SMTP_PORT   Standard: 465
//   REPORT_TO   Vart rapporterna skickas. Standard: luckeluckeson@gmail.com
const tls = require('node:tls');

const REPORT_TO = () => process.env.REPORT_TO || 'luckeluckeson@gmail.com';
const configured = () => Boolean(process.env.SMTP_USER && process.env.SMTP_PASS);

const b64 = (s) => Buffer.from(s, 'utf8').toString('base64');
const encodeHeader = (s) => `=?UTF-8?B?${b64(s)}?=`;
const safeAddress = (s) => (/^[^\s@<>"\r\n]+@[^\s@<>"\r\n]+\.[^\s@<>"\r\n]+$/.test(s) ? s : '');

function sendMail({ to, subject, text, replyTo }) {
  if (!configured()) return Promise.resolve(false);
  const host = process.env.SMTP_HOST || 'smtp.gmail.com';
  const port = Number(process.env.SMTP_PORT) || 465;
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS;

  return new Promise((resolve, reject) => {
    const sock = tls.connect({ host, port, servername: host });
    sock.setEncoding('utf8');
    sock.setTimeout(20000, () => { sock.destroy(); reject(new Error('SMTP: timeout')); });
    sock.on('error', reject);

    let buf = '';
    let waiting = null;
    const check = () => {
      if (!waiting) return;
      const lines = buf.split('\r\n');
      const idx = lines.findIndex((l) => /^\d{3} /.test(l));
      if (idx < 0 || idx >= lines.length - 1) return; // svaret är inte komplett än
      const reply = lines.slice(0, idx + 1).join('\n');
      buf = lines.slice(idx + 1).join('\r\n');
      const w = waiting;
      waiting = null;
      w(reply);
    };
    sock.on('data', (d) => { buf += d; check(); });
    const read = () => new Promise((r) => { waiting = r; check(); });
    const cmd = async (line, expect) => {
      if (line !== null) sock.write(`${line}\r\n`);
      const reply = await read();
      if (!reply.startsWith(String(expect))) throw new Error(`SMTP: ${reply.split('\n').pop()}`);
      return reply;
    };

    const body = b64(text).replace(/.{1,76}/g, '$&\r\n');
    const reply = safeAddress(replyTo || '');
    const message = [
      `From: ${encodeHeader('Samvo')} <${user}>`,
      `To: <${to}>`,
      reply ? `Reply-To: <${reply}>` : null,
      `Subject: ${encodeHeader(subject)}`,
      `Date: ${new Date().toUTCString()}`,
      'MIME-Version: 1.0',
      'Content-Type: text/plain; charset=UTF-8',
      'Content-Transfer-Encoding: base64',
      '',
      body,
    ].filter((l) => l !== null).join('\r\n');

    sock.once('secureConnect', async () => {
      try {
        await cmd(null, 220);
        await cmd('EHLO samvo.local', 250);
        await cmd('AUTH LOGIN', 334);
        await cmd(b64(user), 334);
        await cmd(b64(pass), 235);
        await cmd(`MAIL FROM:<${user}>`, 250);
        await cmd(`RCPT TO:<${to}>`, 250);
        await cmd('DATA', 354);
        await cmd(`${message}\r\n.`, 250);
        sock.write('QUIT\r\n');
        sock.end();
        resolve(true);
      } catch (err) {
        sock.destroy();
        reject(err);
      }
    });
  });
}

module.exports = { sendMail, configured, REPORT_TO };
