const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const html = fs.readFileSync(require.resolve('../index.html'), 'utf8');

test('contact number stays editable with a phone keypad and form suggestions disabled', () => {
    const input = html.match(/<input\b[^>]*\bid="f-contact-phone"[^>]*>/)?.[0];
    assert.ok(input);
    assert.match(input, /\btype="tel"/);
    assert.match(input, /\bautocomplete="off"/);
    assert.match(input, /\bautocorrect="off"/);
    assert.doesNotMatch(input, /\b(?:disabled|readonly|onfocus|onclick|onpaste|oninput)(?:[\s=>])/);
    assert.match(html, /<button\b[^>]*onclick="event\.stopPropagation\(\); window\.usePickupContact\(\)"[^>]*aria-label="휴대폰 연락처 열기 Open Contacts"/);
});
