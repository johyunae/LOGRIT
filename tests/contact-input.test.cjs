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

test('paste is explicit, never overwrites an existing number, and only accepts one phone number', async () => {
    const vm = require('node:vm');
    const start = html.indexOf('        function isContactPhoneText(value)');
    const end = html.indexOf('        window.usePickupContact =', start);
    assert.ok(start >= 0 && end > start);
    const field = {value: ''};
    const hint = {hidden: true, textContent: ''};
    const settings = new Map();
    let copied = '+82 10-0000-0000', reads = 0, saves = 0, denied = false, show = '';
    const window = {saveDraft: () => saves++};
    vm.runInNewContext(html.slice(start, end), {
        window,
        document: {getElementById: id => id === 'f-contact-phone' ? field : id === 'contact-method-recommendation' ? hint : null},
        localStorage: {getItem: key => settings.get(key), setItem: (key, value) => settings.set(key, value)},
        navigator: {clipboard: {readText: async () => { reads++; if (denied) throw Error('Denied'); return copied; }}},
        showToast: text => { show = text; }
    });
    await window.pasteContactPhone({isTrusted: false});
    assert.equal(reads, 0);
    await window.pasteContactPhone({isTrusted: true});
    assert.equal(field.value, '+82 10-0000-0000');
    assert.equal(saves, 1);
    assert.equal(hint.textContent, '추천 · 지난번에 쓴 방법: 붙여넣기');
    assert.deepEqual([...settings.values()], ['paste']);
    copied = '010-1111-1111';
    await window.pasteContactPhone({isTrusted: true});
    assert.equal(reads, 1);
    assert.equal(field.value, '+82 10-0000-0000');
    field.value = '';
    for (const text of ['Some address 12345678', '010-1111-1111\n010-2222-2222', '']) {
        copied = text;
        await window.pasteContactPhone({isTrusted: true});
        assert.equal(field.value, '');
    }
    denied = true;
    await window.pasteContactPhone({isTrusted: true});
    assert.match(show, /길게 누르고 붙여넣기/);
    assert.equal(saves, 1);
});

test('recommendation restores only a known action label and highlights the matching button', () => {
    const vm = require('node:vm');
    const hint = {hidden: true, textContent: ''};
    const highlights = {};
    let lastMethod = null;
    const context = vm.createContext({
        document: {getElementById: id => id === 'contact-method-recommendation' ? hint :
            ({classList: {toggle: (_, on) => { highlights[id] = on; }}})},
        localStorage: {getItem: () => lastMethod, setItem: (_, value) => { lastMethod = value; }}
    });
    const start = html.indexOf('        const contactMethodKey');
    const end = html.indexOf('        window.pasteContactPhone', start);
    vm.runInContext(html.slice(start, end), context);
    vm.runInContext('renderContactMethodRecommendation()', context);
    assert.equal(hint.hidden, true);
    for (const [method, label, paste, contacts] of [
        ['paste', '붙여넣기', true, false],
        ['manual', '직접 입력', false, false],
        ['contacts', '휴대폰 연락처', false, true],
    ]) {
        vm.runInContext('rememberContactMethod(' + JSON.stringify(method) + ')', context);
        assert.equal(lastMethod, method);
        assert.equal(hint.textContent, '추천 · 지난번에 쓴 방법: ' + label);
        assert.equal(highlights['contact-paste-button'], paste);
        assert.equal(highlights['contact-picker-button'], contacts);
    }
    lastMethod = '010-0000-0000';
    vm.runInContext('renderContactMethodRecommendation()', context);
    assert.equal(hint.hidden, true);
    assert.equal(hint.textContent, '');
});
