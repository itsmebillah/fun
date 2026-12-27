// Regression tests for the page-hardening fixes in index.html.
// Run with: node tests/page-hardening.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');

// Evaluate the pure helpers exactly as shipped in the page.
const start = html.indexOf('// --- pure helpers start ---');
const end = html.indexOf('// --- pure helpers end ---');
assert.ok(start !== -1 && end > start, 'pure helper markers present');
const sandbox = {};
vm.runInNewContext(
  html.slice(start, end) + '\nthis.escapeHtml = escapeHtml; this.clamp01 = clamp01; this.formatPlaybackTime = formatPlaybackTime;',
  sandbox
);
const { escapeHtml, clamp01, formatPlaybackTime } = sandbox;

// escapeHtml neutralises markup typed into the chatbot.
assert.equal(
  escapeHtml('<img src=x onerror="alert(1)">'),
  '&lt;img src=x onerror=&quot;alert(1)&quot;&gt;'
);
assert.equal(escapeHtml("a & b's <tag>"), 'a &amp; b&#39;s &lt;tag&gt;');
assert.equal(escapeHtml(null), '');
assert.equal(escapeHtml(undefined), '');
assert.equal(escapeHtml(0), '0');

// clamp01 keeps seek/volume/progress inside range and rejects NaN.
assert.equal(clamp01(0.5), 0.5);
assert.equal(clamp01(-2), 0);
assert.equal(clamp01(7), 1);
assert.equal(clamp01(NaN), 0);
assert.equal(clamp01(Infinity), 0);
assert.equal(clamp01('0.25'), 0.25);

// formatPlaybackTime never renders NaN:NaN before metadata loads.
assert.equal(formatPlaybackTime(0), '0:00');
assert.equal(formatPlaybackTime(65), '1:05');
assert.equal(formatPlaybackTime(600), '10:00');
assert.equal(formatPlaybackTime(NaN), '0:00');
assert.equal(formatPlaybackTime(Infinity), '0:00');
assert.equal(formatPlaybackTime(-5), '0:00');

// Chatbot messages are escaped in both branches, never raw.
assert.equal((html.match(/escapeHtml\(msg\.text\)/g) || []).length, 2);
assert.ok(!html.includes('${msg.text}'), 'no unescaped chatbot message interpolation');

// Portfolio data fields are escaped before innerHTML.
for (const field of ['skill.name', 'project.name', 'project.description', 'item.title', 'item.description']) {
  assert.ok(html.includes(`escapeHtml(${field})`), `${field} escaped`);
}
assert.ok(!html.includes('href="${project.liveUrl}"'), 'live URL not interpolated raw');
assert.ok(html.includes('rel="noopener noreferrer"'), 'external link carries rel');

// Music player: no silent fallback to a different song, seek guards NaN.
assert.ok(!html.includes("this.audio.src = 'https://assets.mixkit.co/music/preview/mixkit-driving-ambition-32.mp3';\n                        this.audio.play();"),
  'broken play() fallback removed');
assert.ok(html.includes('Number.isFinite(this.audio.duration)'), 'seek/progress guard duration');
assert.ok(html.includes('clamp01((e.clientX - rect.left) / rect.width)'), 'seek percent clamped');

// One failed CDN script must not kill the whole page init.
for (const guard of ["typeof AOS === 'undefined'", "typeof THREE === 'undefined'",
                     "typeof Typed === 'undefined'", "typeof particlesJS === 'undefined'"]) {
  assert.ok(html.includes(guard), `init guard: ${guard}`);
}

// Reduced-motion visitors get a static frame, not an endless rAF loop.
assert.ok(html.includes("(prefers-reduced-motion: reduce)"), 'reduced motion respected');

console.log('page-hardening: all checks passed');

// --- 27 Dec 2026 additions ---
const sandbox2 = {};
vm.runInNewContext(
  html.slice(start, end) + '\nthis.buildContactMailto = buildContactMailto; this.isValidEmail = isValidEmail;',
  sandbox2
);
const { buildContactMailto, isValidEmail } = sandbox2;

// Contact form hands off to the visitor's mail app, fully encoded.
const mailto = buildContactMailto({
  name: 'Ayesha Rahman', email: 'ayesha@example.com',
  subject: 'Project & pricing?', message: 'Hello,\nI need a dashboard.'
});
assert.ok(mailto.startsWith('mailto:itsmbillah@gmail.com?subject='));
assert.ok(mailto.includes(encodeURIComponent('Project & pricing?')));
assert.ok(mailto.includes(encodeURIComponent('Hello,\nI need a dashboard.')));
// Header injection via CR/LF in single-line fields is stripped.
const injected = buildContactMailto({
  name: 'Eve\r\nBcc: victim@example.com', email: 'eve@example.com',
  subject: 'Hi\nBcc: victim@example.com', message: 'x'
});
assert.ok(!injected.includes('%0D') && !injected.split('&body=')[0].includes('%0A'));
// Missing/invalid input produces no mailto at all.
assert.equal(buildContactMailto({ name: '', email: 'a@b.co', message: 'x' }), '');
assert.equal(buildContactMailto({ name: 'A', email: 'not-an-email', message: 'x' }), '');
assert.equal(buildContactMailto({ name: 'A', email: 'a@b.co', message: '  ' }), '');
assert.equal(buildContactMailto(null), '');
assert.equal(buildContactMailto({ name: 'A', email: 'a@b.co', message: 'x' })
  .includes(encodeURIComponent('Portfolio contact')), true);
assert.ok(isValidEmail(' a@b.co ') && !isValidEmail('a@b') && !isValidEmail('a b@c.co'));
// No fake success: the old discard-and-thank handler is gone.
assert.ok(!html.includes('Thank you for your message! I will contact you soon.'));
assert.ok(html.includes('window.location.href = mailto;'));

// GitHub links use the real login, not the email prefix.
assert.ok(!html.includes('https://github.com/itsmbillah'));
assert.equal((html.match(/https:\/\/github\.com\/itsmebillah"/g) || []).length, 2);
// Every target=_blank link carries rel=noopener.
const blanks = html.match(/target="_blank"[^>]*/g) || [];
assert.ok(blanks.length >= 7 && blanks.every(t => t.includes('rel="noopener noreferrer"')));

// Loader hides even if an init step throws; sections init independently.
assert.ok(html.includes('setTimeout(hideLoader, 2500)'));
for (const step of ["initOptional('Music player'", "initOptional('Chatbot'",
                    "initOptional('Skills', renderSkills)",
                    "initOptional('UI interactions', setupUIInteractions)"]) {
  assert.ok(html.includes(step), `guarded init: ${step}`);
}

console.log('page-hardening: 27 Dec additions passed');
