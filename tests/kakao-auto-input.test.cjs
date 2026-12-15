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

test('Kakao: company / passenger after routes goes into company and name, with default or explicit count', () => {
    const airportPickup = '.12월 5일 10:50분\n.출~김해국제선(KE1403)\n.도~테스트빌리지\n';
    for (const [line, name, count] of [
        ['ABC / Kenji Tanaka', 'Kenji Tanaka', '1'],
        ['ABC / Alex', 'Alex', '1'],
        ['ABC／Kenji Tanaka', 'Kenji Tanaka', '1'],
        ['ABC / Kenji Tanaka +2', 'Kenji Tanaka +2', '3'],
        ["ABC / Kenji's 4 Family", 'Kenji', '4'],
        ["인원: 6명\n.ABC / Kenji's 4 Family", 'Kenji', '6'],
    ]) {
        const result = runAutoInput(airportPickup + '.' + line + '\n.밴으로~');
        assert.equal(result['f-pickup-company'], 'ABC', line);
        assert.equal(result['f-passenger-name'], name, line);
        assert.equal(result['f-people'], count, line);
        assert.equal(result['f-supplier'], '', line);
        assert.equal(result['f-note'], '밴으로~', line);
        assert.equal(result['f-time'], '10:50', line);
        assert.equal(result['f-departure'], 'KE1403', line);
        assert.equal(result['f-arrival'], '테스트빌리지', line);
    }
});

test('Kakao: slash-separated payment instructions stay in the memo', () => {
    const result = runAutoInput(route + '.ABC / Cash Payment');
    assert.equal(result['f-passenger-name'], '');
    assert.equal(result['f-people'], '');
    assert.equal(result['f-pickup-company'], '');
    assert.equal(result['f-note'], 'ABC / Cash Payment');
});

test('Kakao: company headcount and the next line with both passenger names fill separate fields', () => {
    const groupRoute = '.12월 5일 13:20분\n.출~테스트호텔\n.도~김해국제선\n';
    const result = runAutoInput(groupRoute + '.ABC 인원 2명\n.Kenji Tanaka & Min Lee\n.밴으로~');
    assert.equal(result['f-pickup-company'], 'ABC');
    assert.equal(result['f-passenger-name'], 'Kenji Tanaka & Min Lee');
    assert.equal(result['f-people'], '2');
    assert.equal(result['f-supplier'], '');
    assert.equal(result['f-time'], '13:20');
    assert.equal(result['f-departure'], '테스트호텔');
    assert.equal(result['f-arrival'], '국제');
    assert.equal(result['f-note'], '밴으로~');
});

test('Kakao: explicit passenger labels take priority and non-name lines remain notes', () => {
    const labeled = runAutoInput(route + '.ABC 인원 2명\n.이름: Kenji Tanaka & Min Lee\n.카니발로~');
    assert.equal(labeled['f-pickup-company'], 'ABC');
    assert.equal(labeled['f-passenger-name'], 'Kenji Tanaka & Min Lee');
    assert.equal(labeled['f-people'], '2');
    assert.equal(labeled['f-note'], '카니발로~');
    const missing = runAutoInput(route + '.ABC 인원 2명\n.현장결제');
    assert.equal(missing['f-pickup-company'], 'ABC');
    assert.equal(missing['f-passenger-name'], '');
    assert.equal(missing['f-people'], '2');
    assert.equal(missing['f-note'], '현장결제');
});

test('Kakao: an English passenger with a Korean honorific still fills name, company and count', () => {
    const trip = '.12월 5일 17시\n.출~테스트빌리지 B\n.도~김해국제선\n';
    const memo = '.가족 배웅하러 / 일부 개인결제건\n.연락처 받으세요~';
    for (const [line, company, count] of [
        ['.ABC / Alex Rivera 님', 'ABC', '1'],
        ['.ABC／Alex Rivera님', 'ABC', '1'],
        ['.Alex Rivera 님', '', '1'],
        ['.ABC / Alex Rivera 님 +2', 'ABC', '3'],
    ]) {
        const result = runAutoInput(trip + line + '\n' + memo);
        assert.equal(result['f-pickup-company'], company, line);
        assert.equal(result['f-passenger-name'], count === '3' ? 'Alex Rivera +2' : 'Alex Rivera', line);
        assert.equal(result['f-people'], count, line);
        assert.equal(result['f-time'], '17:00', line);
        assert.equal(result['f-note'], '가족 배웅하러 / 일부 개인결제건\n연락처 받으세요~', line);
        assert.equal(result['f-contact-phone'], '', line);
    }
});
test('Kakao: multiple passengers with honorifics stay together in the name field', () => {
    const result = runAutoInput(route + '.ABC 인원 2명\n.Alex Rivera 님 & Min Lee님\n.밴으로~');
    assert.equal(result['f-pickup-company'], 'ABC');
    assert.equal(result['f-passenger-name'], 'Alex Rivera & Min Lee');
    assert.equal(result['f-people'], '2');
    assert.equal(result['f-note'], '밴으로~');
});

test('Kakao: departure from an airport uses the MH flight code alone, including leading zero', () => {
    for (const flight of ['MH 084', 'MH084']) {
        const result = runAutoInput('.12월 5일 18:35분\n.출~김해국제선(' + flight + ')\n.도~테스트빌리지 B\n.Alex Kim\n.일부 개인결제건');
        assert.equal(result['f-departure'], flight);
        assert.equal(result['f-arrival'], '테스트빌리지 B');
        assert.equal(result['f-time'], '18:35');
        assert.equal(result['f-note'], '일부 개인결제건');
    }
});

test('Kakao: name & 6 Family counts the named passenger plus six companions', () => {
    const trip = '.12월 5일 18:35분\n.출~김해국제선(MH 084)\n.도~테스트빌리지 B\n';
    const memo = '.일부 개인결제건\n.연락처 받으세요~';
    for (const [line, count, company] of [
        ['.Alex Rivera & 6 Family', '7', ''],
        ['.Alex Rivera님 ＆ 6 family', '7', ''],
        ['.ABC / Alex Rivera & 6 Family', '7', 'ABC'],
        ['인원: 8명\n.Alex Rivera & 6 Family', '8', ''],
        [".Alex Rivera's 4 Family", '4', ''],
    ]) {
        const result = runAutoInput(trip + line + '\n' + memo);
        assert.equal(result['f-passenger-name'], 'Alex Rivera', line);
        assert.equal(result['f-people'], count, line);
        assert.equal(result['f-pickup-company'], company, line);
        assert.equal(result['f-departure'], 'MH 084', line);
        assert.equal(result['f-note'], '일부 개인결제건\n연락처 받으세요~', line);
    }
});

test('Kakao: standalone JGC and one long name keep separate fields and preserve notes', () => {
    for (const body of [
        '.JGC\n.Amir Daniel Hakim Bin Omar',
        '.JGC\n.Amir Daniel Hakim\n.Bin Omar',
        '.JGC\n.Amir Daniel Hakim Bin\n.Omar',
        '.JGC / Amir Daniel Hakim Bin Omar',
        '.JGC / Amir Daniel Hakim\n.Bin Omar',
    ]) {
        const result = runAutoInput(route + body + '\n.현장결제\n.스타리아 부탁드립니다');
        assert.equal(result['f-pickup-company'], 'JGC', body);
        assert.equal(result['f-passenger-name'], 'Amir Daniel Hakim Bin Omar', body);
        assert.equal(result['f-people'], '1', body);
        assert.equal(result['f-supplier'], '', body);
        assert.equal(result['f-note'], '현장결제\n스타리아 부탁드립니다', body);
    }
});
test('Kakao: a different uppercase token is not promoted to company and an unrelated line is not joined', () => {
    const unknown = runAutoInput(route + '.LEE\n.Kim Min');
    assert.equal(unknown['f-pickup-company'], '');
    assert.equal(unknown['f-passenger-name'], 'LEE');
    const noJoin = runAutoInput(route + '.JGC\n.Amir Daniel\n.Alex Kim');
    assert.equal(noJoin['f-passenger-name'], 'Amir Daniel');
    assert.equal(noJoin['f-note'], 'Alex Kim');
});

test('Kakao: JGC 1명 is company and one passenger, not the passenger name', () => {
    const trip = '.12월 6일 16시\n.출~테스트빌리지 C\n.도~김해국제선\n';
    for (const body of [
        '.JGC 1명\nAmir Daniel Hakim Bin Mat Omar',
        '.JGC 1명\nAmir Daniel Hakim\nBin Mat Omar',
        '.jgc 1 명\nAmir Daniel Hakim Bin\nMat Omar',
    ]) {
        const result = runAutoInput(trip + body + '\n.스타리아 부탁드립니다');
        assert.equal(result['f-pickup-company'], 'JGC', body);
        assert.equal(result['f-passenger-name'], 'Amir Daniel Hakim Bin Mat Omar', body);
        assert.equal(result['f-people'], '1', body);
        assert.equal(result['f-note'], '스타리아 부탁드립니다', body);
    }
    const other = runAutoInput(trip + '.Alex 1명\n.스타리아 부탁드립니다');
    assert.equal(other['f-pickup-company'], '');
    assert.equal(other['f-passenger-name'], 'Alex');
    assert.equal(other['f-people'], '1');
});

test('Kakao: all five consecutive passenger lines are collected in the name field', () => {
    const nightTrip = '.12월 6일 22시\n.출~김해국제선(KE2132)\n.도~테스트호텔\n.JGC 인원 5명\n';
    const passengers = ['Kenji Tanaka', 'Akira Kato', 'Ren Sato', 'Min Lee', 'Yuki Mori'];
    const result = runAutoInput(nightTrip + passengers.map(name => '.' + name).join('\n') + '\n.현장결제\n.스타리아 부탁드립니다');
    assert.equal(result['f-pickup-company'], 'JGC');
    assert.equal(result['f-passenger-name'], passengers.join(', '));
    assert.equal(result['f-people'], '5');
    assert.equal(result['f-departure'], 'KE2132');
    assert.equal(result['f-arrival'], '테스트호텔');
    assert.equal(result['f-time'], '22:00');
    assert.equal(result['f-note'], '현장결제\n스타리아 부탁드립니다');
});
test('Kakao: group collection stops at the stated count or the first memo', () => {
    const bounded = runAutoInput(route + '.JGC 인원 2명\n.Kenji Tanaka\n.Akira Kato\n.Ren Sato');
    assert.equal(bounded['f-passenger-name'], 'Kenji Tanaka, Akira Kato');
    assert.equal(bounded['f-note'], 'Ren Sato');
    const interrupted = runAutoInput(route + '.JGC 인원 5명\n.Kenji Tanaka\n.Cash Payment\n.Ren Sato');
    assert.equal(interrupted['f-passenger-name'], 'Kenji Tanaka');
    assert.equal(interrupted['f-people'], '5');
    assert.equal(interrupted['f-note'], 'Cash Payment\nRen Sato');
});

test('Kakao: name-only riders joined with an ampersand are not left in notes', () => {
    const trip = '.12월 7일\n14시\n.출~테스트호텔\n.도~김해국제선(마중 픽업)\n';
    const memo = '유단비 12만원 결제후 영수증\n손님께 전달\n단말기 챙기시기요~~';
    for (const [line, names, count, company] of [
        ['.Sato & Mori 님', 'Sato & Mori', '2', ''],
        ['.Sato님 ＆ Mori님', 'Sato ＆ Mori', '2', ''],
        ['.JGC\n.Sato & Mori 님', 'Sato & Mori', '2', 'JGC'],
        ['.ABC / Sato & Mori 님', 'Sato & Mori', '2', 'ABC'],
        ['인원: 4명\n.Sato & Mori 님', 'Sato & Mori', '4', ''],
    ]) {
        const result = runAutoInput(trip + line + '\n' + memo);
        assert.equal(result['f-passenger-name'], names, line);
        assert.equal(result['f-people'], count, line);
        assert.equal(result['f-pickup-company'], company, line);
        assert.equal(result['f-supplier'], '', line);
        assert.equal(result['f-note'], memo, line);
    }
    const memoOnly = runAutoInput(trip + '.Cash & Card\n' + memo);
    assert.equal(memoOnly['f-passenger-name'], '');
    assert.equal(memoOnly['f-note'], 'Cash & Card\n' + memo);
});

test('Kakao: common passenger count shorthand keeps the name and memo separate', () => {
    const trip = '.12월 7일\n15:05분\n.출~김해국제선(KE2130)\n.도~테스트호텔\n';
    const memo = '유단비 26만원 결제후 영수증\n손님께 전달\n14시 손님 내려줄때 연락처 받기\n부산 기사님과 함께 진행요~';
    for (const [line, name, count, company] of [
        ['.Sato + 6P', 'Sato', '7', ''],
        ['.Sato님＋6p', 'Sato', '7', ''],
        ['.Sato (+ 6 pax)', 'Sato', '7', ''],
        ['.Sato + 6명', 'Sato', '7', ''],
        ['.Sato 6명', 'Sato', '6', ''],
        ['.Sato +6 Family', 'Sato', '7', ''],
        ['.Sato & 6P', 'Sato', '7', ''],
        ['.Sato 7P', 'Sato', '7', ''],
        ['.Sato (7 ppl)', 'Sato', '7', ''],
        ['.Sato / 7 persons', 'Sato', '7', ''],
        ['.Sato & Mori + 5P', 'Sato & Mori', '7', ''],
        ['.Sato & Mori 7P', 'Sato & Mori', '7', ''],
        ['.JGC / Sato +6P', 'Sato', '7', 'JGC'],
        ['.JGC\n.Sato +6P', 'Sato', '7', 'JGC'],
        ['.JGC 7P\n.Sato', 'Sato', '7', 'JGC'],
        ['.JGC 인원 8명\n.Sato +6P', 'Sato', '8', 'JGC'],
        ['인원: 8명\n.Sato +6P', 'Sato', '8', ''],
        ['인원 8명\n.Sato +6P', 'Sato', '8', ''],
        ['이름: Sato +6P', 'Sato', '7', ''],
        ['7P\n.Sato', 'Sato', '7', ''],
    ]) {
        const result = runAutoInput(trip + line + '\n.' + memo);
        assert.equal(result['f-passenger-name'], name, line);
        assert.equal(result['f-people'], count, line);
        assert.equal(result['f-pickup-company'], company, line);
        assert.equal(result['f-supplier'], '', line);
        assert.equal(result['f-note'], memo, line);
        assert.equal(result['f-time'], '15:05', line);
        assert.equal(result['f-departure'], 'KE2130', line);
        assert.equal(result['f-arrival'], '테스트호텔', line);
    }
    for (const line of ['유단비 +6P', 'Cash +6P', 'Sato +6PC', '스타리아 7P']) {
        const result = runAutoInput(trip + '.' + line + '\n.' + memo);
        assert.equal(result['f-passenger-name'], '', line);
        assert.equal(result['f-people'], '', line);
        assert.equal(result['f-note'], line + '\n' + memo, line);
    }
});

test('Kakao: consecutive full names after the route count as separate passengers without a company or total', () => {
    const trip = '.12월 7일\n22시\n.출~김해국제선(KE2134)\n.도~테스트빌리지 B\n';
    const memo = '일부 개인결제건\n금액 알려주세요~\n연락 부탁드립니다^^';
    for (const [lines, count, wanted] of [
        ['.YUKI SATO\n.REN SATO', '2', 'YUKI SATO, REN SATO'],
        ['.Yuki Sato 님\n.Ren Mori님\n.Min Lee', '3', 'Yuki Sato, Ren Mori, Min Lee'],
        ['.김민수님\n.이서연님', '2', '김민수, 이서연'],
        ['.Yuki & Ren 님\n.Min Lee', '3', 'Yuki & Ren, Min Lee'],
        ['인원: 3명\n.Yuki Sato\n.Ren Mori', '3', 'Yuki Sato, Ren Mori'],
        ['.JGC\n.YUKI SATO\n.REN SATO', '2', 'YUKI SATO, REN SATO'],
    ]) {
        const result = runAutoInput(trip + lines + '\n.' + memo);
        assert.equal(result['f-passenger-name'], wanted, lines);
        assert.equal(result['f-people'], count, lines);
        assert.equal(result['f-note'], memo, lines);
        assert.equal(result['f-time'], '22:00', lines);
        assert.equal(result['f-departure'], 'KE2134', lines);
    }
    for (const [lines, count, wanted, notePrefix] of [
        ['인원: 1명\n.Yuki Sato\n.Ren Mori', '1', 'Yuki Sato', 'Ren Mori'],
        ['.Yuki Sato\n.Cash Payment\n.Ren Mori', '1', 'Yuki Sato', 'Cash Payment\nRen Mori'],
        ['.Yuki Sato\n.Meet Driver', '1', 'Yuki Sato', 'Meet Driver'],
        ['.Yuki Sato + 6P\n.Ren Mori', '7', 'Yuki Sato', 'Ren Mori'],
    ]) {
        const result = runAutoInput(trip + lines + '\n.' + memo);
        assert.equal(result['f-passenger-name'], wanted, lines);
        assert.equal(result['f-people'], count, lines);
        assert.equal(result['f-note'], notePrefix + '\n' + memo, lines);
    }
});

test('Kakao: Korean company and surname-comma-given name do not get left in memo',()=>{
    const trip='.12월 8일 10:50분\n.출~김해국제선(SQ616)\n.도~테스트호텔\n';
    const memo='카드 13만원 결제후 영수증 손님께\n전달 부탁드립니다~';
    for(const [line,names,count,company,agency] of [
        ['테스트테크 / Harper,Avery','Harper, Avery','1','테스트테크',''],
        ['테스트테크 ／ HARPER，AVERY님','HARPER, AVERY','1','테스트테크',''],
        ['ABC / Harper, Avery','Harper, Avery','1','ABC',''],
        ['JGC\nHarper,Avery','Harper, Avery','1','JGC',''],
        ['Harper,Avery','Harper, Avery','1','',''],
        ['테스트테크 / Harper,Avery +6P','Harper, Avery','7','테스트테크',''],
        ['거래처명: 테스트여행\n인원: 2명\n테스트테크 / Harper,Avery','Harper, Avery','2','테스트테크','테스트여행'],
    ]) {
        const result=runAutoInput(trip+'.'+line+'\n.'+memo);
        assert.equal(result['f-passenger-name'],names,line);
        assert.equal(result['f-pickup-company'],company,line);
        assert.equal(result['f-people'],count,line);
        assert.equal(result['f-supplier'],agency,line);
        assert.equal(result['f-note'],memo,line);
        assert.equal(result['f-amount-display'],'',line);
    }
    for(const line of ['테스트테크 / 카드 결제','메모 / Cash, Receipt','테스트테크 / Cash, Receipt']) {
        const result=runAutoInput(trip+'.'+line+'\n.'+memo);
        assert.equal(result['f-passenger-name'],'',line);
        assert.equal(result['f-note'],line+'\n'+memo,line);
    }
});

test('Kakao: names below a numbered drop-off leave its original route and rider count unchanged',()=>{
    const trip='.12월 8일 13:20분\n.출~테스트빌리지\n.도~테스트호텔 A\n';
    const names='KIRAN & RAVI & DEVAN';
    const memo='현장결제\n영수증 전달 부탁드립니다';
    const stop='도 2~테스트호텔 B(3명)';
    for (const [line,expected] of [
        [stop,names],
        ['도착지2: 테스트호텔 B (3 명)','Kiran & Ravi & Devan'],
        ['도착 2 ～ 테스트호텔 B',names]
    ]) {
        const raw=trip+'인원: 5명\n.'+line;
        const before=runAutoInput(raw+'\n.'+memo);
        const result=runAutoInput(raw+'\n.'+expected+'\n.'+memo);
        assert.equal(result['f-passenger-name'],expected,line);
        for (const field of ['f-people','f-departure','f-arrival','f-time','f-note']) {
            assert.equal(result[field],before[field],field+' '+line);
        }
        assert.equal(result['f-note'],line+'\n'+memo);
    }
    const unnamed=runAutoInput(trip+'.'+stop+'\n.'+names);
    assert.equal(unnamed['f-passenger-name'],names);
    assert.equal(unnamed['f-people'],'');
    const numberedOnly=runAutoInput('.12월 8일 13:20분\n.출~테스트빌리지\n.'+stop+'\n.'+names);
    assert.equal(numberedOnly['f-passenger-name'],names);
    assert.equal(numberedOnly['f-note'],stop);
    for (const body of [
        stop+'\nCash & Card & Receipt',
        stop+'\nLUGGAGE & ASSISTANCE & PICKUP',
        stop+'\nKIRAN & RAVI',
        stop+'\n현장결제\n'+names,
        stop+'\n'+names+'\n도 3~테스트호텔 C(2명)\nKAI & MIN',
    ]) {
        const result=runAutoInput(trip+'.'+body);
        assert.equal(result['f-passenger-name'],'',body);
    }
    const labeled=runAutoInput(trip+'.이름: Alex Kim\n.'+stop+'\n.'+names);
    assert.equal(labeled['f-passenger-name'],'Alex Kim');
    assert.match(labeled['f-note'],/KIRAN & RAVI & DEVAN/);
});


test('Kakao converts known English departure and destination without translating the passenger name',()=>{
    const result=runAutoInput('12월 5일\n09:00\n출발: #104-2003, Okpo Elcru Landmark\n도착: Hotel Stay On, Geoje\n이름: Alex Kim');
    assert.equal(result['f-departure'],'옥포 엘크루 랜드마크 104동 2003호');
    assert.equal(result['f-arrival'],'거제 호텔 스테이온');
    assert.equal(result['f-passenger-name'],'Alex Kim');
});

test('Kakao separates a long name with initials from alternative party counts and a company label',()=>{
    const result=runAutoInput('12월 15일\n18:30\n출: 예시 숙소\n도: 예시 터미널\nA CASEY B RYU + 1 또는 2P\n회사명 MISC\n거래처: 예시거래처\n현장결제');
    assert.equal(result['f-passenger-name'],'A CASEY B RYU');
    assert.equal(result['f-people'],'');
    assert.equal(result['f-pickup-company'],'MISC');
    assert.equal(result['f-supplier'],'예시거래처');
    assert.equal(result['f-note'],'인원 확인: + 1 또는 2P\n현장결제');
    assert.equal(result['f-departure'],'예시 숙소');
    assert.equal(result['f-arrival'],'예시 터미널');
});
test('Kakao respects a separate total for a labeled conditional name and keeps company out of sales',()=>{
    const result=runAutoInput('12월 15일\n18:30\n출: 예시 숙소\n도: 예시 터미널\n이름: A Casey B Ryu +1 or 2P\n인원: 2명\n회사명: MISC');
    assert.equal(result['f-passenger-name'],'A Casey B Ryu');
    assert.equal(result['f-people'],'2');
    assert.equal(result['f-pickup-company'],'MISC');
    assert.equal(result['f-supplier'],'');
    assert.equal(result['f-note'],'인원 확인: +1 or 2P');
});

test('Kakao does not mistake an alternative-count name for departure in positional dispatch',()=>{
    const result=runAutoInput('15-Dec\n18:30\nA CASEY B RYU + 1 또는 2P\n삼성호텔\n예시 숙소\n회사명 MISC');
    assert.equal(result['f-passenger-name'],'A CASEY B RYU');
    assert.equal(result['f-departure'],'삼성호텔');
    assert.equal(result['f-arrival'],'예시 숙소');
    assert.equal(result['f-people'],'');
});
