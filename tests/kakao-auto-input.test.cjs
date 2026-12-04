const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const booking = require('../booking-image.js');
const html = fs.readFileSync(require.resolve('../index.html'), 'utf8');

function runAutoInput(raw) {
    const fields = new Map([['f-date', {value: '2026-12-04'}]]);
    const document = {getElementById(id) {
        if (id === 'auto-input-modal') return {remove() {}};
        if (!fields.has(id)) fields.set(id, {value: ''});
        return fields.get(id);
    }};
    const window = {saveDraft() {}};
    const ctx = vm.createContext({document, window, LogritBookingImage: booking, showToast() {}});
    vm.runInContext(html.slice(html.indexOf('        function readBookingDate'), html.indexOf('        window.saveImageBookings')), ctx);
    window.parseAutoInputText(raw);
    return Object.fromEntries([...fields].map(([key, el]) => [key, el.value]));
}

const route = '.12월 5일\n09시\n.출~테스트빌리지 B\n.도~김해국제선\n';
test('Kakao: possessive passenger and family size after labeled route go into their own fields', () => {
    const result = runAutoInput(route + ".Alex's 4 Family\n(가족 관련 참고)\n.일부 개인결제건\n.카니발로~");
    assert.equal(result['f-passenger-name'], 'Alex');
    assert.equal(result['f-people'], '4');
    assert.equal(result['f-note'], '(가족 관련 참고)\n일부 개인결제건\n카니발로~');
    assert.equal(result['f-time'], '09:00');
    assert.equal(result['f-date'], '2026-12-05');
    assert.equal(result['f-departure'], '테스트빌리지 B');
    assert.equal(result['f-arrival'], '국제');
});
test('Kakao: name-only after labeled route becomes one; explicit counts and companions win', () => {
    for (const [line, name, count] of [
        ['.Alex Kim', 'Alex Kim', '1'],
        ['.김민수님', '김민수', '1'],
        ['.Alex Kim +2', 'Alex Kim +2', '3'],
        ["인원: 5명\n.Alex’s 4 Family", 'Alex', '5'],
        ["5명\n.Alex's 4 Family", 'Alex', '5'],
        ['이름: Alex Kim', 'Alex Kim', '1'],
        ['.현장결제', '', ''],
        ['.일부 개인결제건\n.카니발로~', '', ''],
        ['메모: Alex Kim 4 Family', '', ''],
    ]) {
        const result = runAutoInput(route + line);
        assert.equal(result['f-passenger-name'], name, line);
        assert.equal(result['f-people'], count, line);
    }
});
test('Kakao: standard time, name and route order is still recognized', () => {
    const result = runAutoInput('12월 5일\n09:00\nAlex Kim\n테스트빌리지 B\n김해국제선');
    assert.equal(result['f-passenger-name'], 'Alex Kim');
    assert.equal(result['f-people'], '1');
    assert.equal(result['f-departure'], '테스트빌리지 B');
    assert.equal(result['f-arrival'], '국제');
});
