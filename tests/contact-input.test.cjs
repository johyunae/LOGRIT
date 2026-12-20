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

const vm = require('node:vm');
function options({phone='010-1234-5678', ua='LOGRIT-Android/15 LOGRIT-ContactActions'}={}) {
    const prompts=[], toasts=[], copied=[];
    const dialog = { style:{}, querySelector(){return null;}, addEventListener(type, cb){this[type+'Handler']=cb;}, setAttribute(){},
        showModal(){this.open=true;}, close(){this.open=false;this.closeHandler();}, remove(){} };
    const context={document:{getElementById:id=>id==='f-contact-phone'?{value:phone}:null,
        createElement:()=>dialog,body:{appendChild(){}}},
        navigator:{userAgent:ua,clipboard:{writeText:async value=>copied.push(value)}},
        prompt:(...args)=>(prompts.push(args),'ok'),showToast:x=>toasts.push(x)};
    vm.createContext(context);
    vm.runInContext('window=globalThis; window.location={href:""};'+html.slice(
        html.indexOf('        function renderContactShareButton('),html.indexOf('        function refreshPickupContact(')),context);
    context.openRecordContactMenu();
    return {context,dialog,prompts,copied,toasts,click:action=>dialog.clickHandler({target:{closest:()=>({dataset:{contactAction:action}})}})};
}
test('share icon opens contact options without automatically handing off the number', () => {
    assert.match(html, /aria-label="연락하기 Contact options"/);
    const a=options();
    assert.equal(a.dialog.open,true);
    assert.match(a.dialog.innerHTML, /연락처: 01012345678/);
    for (const label of ['전화','문자','카카오톡','WhatsApp','LINE','번호 복사']) assert.ok(a.dialog.innerHTML.includes(label));
    assert.deepEqual(a.prompts,[]);
});
test('native dial and SMS use the typed number; Kakao and LINE receive no number', async () => {
    for (const [action,target] of [['dial','01012345678'],['sms','01012345678'],['kakao',''],['line','']]) {
        const a=options();
        await a.click(action);
        assert.deepEqual(a.prompts,[['LOGRIT_CONTACT_ACTION',action+':'+target]]);
        assert.equal(a.dialog.open,false);
    }
});
test('WhatsApp converts Korean mobiles, respects explicit country codes and does not guess', async () => {
    for (const [phone,expected] of [['010-1234-5678','821012345678'],['+1 (415) 555-0109','14155550109'],['0033 612345678','33612345678']]) {
        const a=options({phone});
        await a.click('whatsapp');
        assert.deepEqual(a.prompts,[['LOGRIT_CONTACT_ACTION','whatsapp:'+expected]]);
    }
    const a=options({phone:'051-123-4567'});
    await a.click('whatsapp'); assert.deepEqual(a.prompts,[]); assert.match(a.toasts[0],/국가번호/);
});
test('malformed numbers are rejected; older Android avoids the unsupported bridge',async () => {
    const bad=options({phone:'010-1234-5678;data:'});assert.equal(bad.dialog.open,undefined);
    const old=options({ua:'LOGRIT-Android/14 LOGRIT-Contacts'});
    await old.click('sms'); assert.deepEqual(old.prompts,[]);assert.equal(old.context.location.href,'');
    await old.click('copy'); assert.deepEqual(old.copied,['01012345678']);
    const browser=options({ua:'Chrome'});
    await browser.click('sms');assert.equal(browser.context.location.href,'sms:01012345678');
});

test('older Play Store versions do not show a share button they cannot use', () => {
    const { context } = options();
    assert.equal(context.renderContactShareButton('LOGRIT-Android/14 LOGRIT-Contacts'), '');
    assert.match(context.renderContactShareButton('LOGRIT-Android/99 LOGRIT-ContactActions'), /data-lucide="share-2"/);
});
