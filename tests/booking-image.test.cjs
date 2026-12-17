const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const booking=require('../booking-image.js');
const html=fs.readFileSync(require('node:path').join(__dirname,'../index.html'),'utf8');
function gridImage(rowCount=2, header=true) {
    const width=1361,height=(header ? 49 : 1)+98*rowCount;
    const pixels=new Uint8ClampedArray(width*height*4).fill(255);
    const xs=[0,77,149,237,309,508,696,897,969,1066,1227,1360];
    const ys=header ? [0,48,...Array.from({length:rowCount},(_,i)=>146+98*i)] : [0,...Array.from({length:rowCount},(_,i)=>98*(i+1))];
    const dark=(x,y)=>{const p=(y*width+x)*4;pixels[p]=pixels[p+1]=pixels[p+2]=0;};
    xs.forEach(x=>{for(let y=0;y<height;y++)dark(x,y);});
    ys.forEach(y=>{for(let x=0;x<width;x++)dark(x,y);});
    return {pixels,width,height};
}
function geometry(n) {const g=gridImage(n);return booking.detectTable(g.pixels,g.width,g.height);}
function parser() {
    const ctx=vm.createContext({Date});
    vm.runInContext(html.slice(html.indexOf('        function readBookingDate'),html.indexOf('        window.parseAutoInputText')),ctx);
    return ctx;
}
const cells=(overrides={})=>Object.assign(['12-Dec','SAT','07:00','4',"Alexandre MILENKOVIC family (010-5175-6630)",'Mijin Tower Palace','Busan International Airport','KE1406','','DRIVER TO IGNORE','HL'],overrides);
function row(overrides={}) {const c=parser();return booking.rowBooking(cells(overrides),'2026-11-03','',c.readBookingDate,c.koreanBookingPlace,c.bookingAirportTerminal);}
test('the 11-column screenshot splits into two isolated data rows, excluding the header',()=>{
    const grid=geometry(2);assert.equal(grid.rows.length,2);assert.equal(grid.xs.length,12);
    assert.ok(grid.rows[0].top>grid.headerBottom);assert.ok(grid.rows[0].bottom<grid.rows[1].top);
});
test('many rows have no two-row limit; a single candidate row retains its header bounds',()=>{
    assert.equal(geometry(9).rows.length,9);
    assert.deepEqual(geometry(1).singleRowHeader,{top:2,bottom:46});
    assert.deepEqual(geometry(1).rows,[{top:50,bottom:144}]);
    assert.equal(booking.detectTable(new Uint8ClampedArray(300*100*4).fill(255),300,100),null);
});
test('a cropped single row keeps its date separate from pickup time',()=>{
    const g=gridImage(1,false), grid=booking.detectTable(g.pixels,g.width,g.height);
    assert.equal(grid.headerBottom,null);
    assert.deepEqual(grid.rows,[{top:2,bottom:96}]);
    const recognized=row({0:'9-Nov',1:'MON',2:'07:10'});
    assert.equal(recognized.date,'2026-11-09');
    assert.equal(recognized.time,'07:10');
    assert.equal(row({0:'',2:'07:10'}).date,'');
    assert.throws(()=>booking.validate([row({0:'',2:'07:10'})]),/날짜/);
});
test('different row dates, routes, people and remarks stay separate across a year boundary',()=>{
    const c=parser(),first=row();
    const second=booking.rowBooking(cells({0:'1-Jan',1:'FRI',2:'19:35',3:'5',5:'Busan International Airport',6:'Mijin Tower Palace',7:'KE1407',10:'SECOND ONLY'}),'2026-11-03',first.date,c.readBookingDate,c.koreanBookingPlace,c.bookingAirportTerminal);
    assert.equal(first.date,'2026-12-12');assert.equal(first.time,'07:00');assert.equal(first.people,'4');assert.equal(first.arrival,'국제 KE1406');
    assert.equal(second.date,'2027-01-01');assert.equal(second.time,'19:35');assert.equal(second.people,'5');assert.equal(second.departure,'KE1407');assert.equal(second.arrival,'미진타워팰리스');
    assert.equal(first.passengerName,'Alexandre MILENKOVIC family');assert.equal(first.contactPhone,'010-5175-6630');assert.equal(first.note,'HL');assert.ok(!first.note.includes('SECOND ONLY'));assert.ok(!second.note.includes('HL'));assert.ok(!second.note.includes('DRIVER'));
    assert.equal(booking.validate([first,second]).length,2);
});
test('explicit years are respected; unreadable dates, people and flight numbers are left for correction',()=>{
    assert.equal(row({0:'1-Jan-2028'}).date,'2028-01-01');
    assert.equal(row({0:'not a date'}).date,'');assert.equal(row({3:'45 5'}).people,'');assert.equal(row({7:'KE1406 KE1407'}).arrival,'국제');
    assert.throws(()=>booking.validate([row({0:'31-Feb'})]),/날짜/);
    assert.throws(()=>booking.validate([row({2:'28:10'})]),/시간/);
    assert.throws(()=>booking.validate([row({3:''})]),/인원/);
    assert.throws(()=>booking.validate([]),/선택/);
});
test('retrying import skips existing rows and duplicate rows within the selected batch',()=>{
    const first=row(),second=row({2:'19:35'});
    assert.deepEqual(booking.freshRows([first,second,first],[first]),[second]);
    const legacy={...first,passengerName:undefined,note:[first.passengerName,first.note].join('\n')};
    assert.deepEqual(booking.freshRows([first],[legacy]),[]);
    const differentPassenger={...first,passengerName:'Jane Kim, Alex Lee'};
    assert.deepEqual(booking.freshRows([differentPassenger],[first]),[differentPassenger]);
});
test('OCR uses a separate crop for each cell and each row, keeping even failed rows for review',async()=>{
    const g=gridImage(3),c=parser(),crops=[],values=[];
    const targets=[0,1,2,3,4,5,6,7,10];
    for(let r=0;r<3;r++)for(const ci of targets)values.push(cells({0:r===0?'12-Dec':`${r}-Jan`,1:'',2:`0${7+r}:00`,10:`ROW ${r+1}`})[ci]);
    const original=global.document;
    global.document={createElement:()=>{
        const canvas={};canvas.getContext=()=>({drawImage:(...args)=>{if(args.length>3)crops.push(args.slice(1,5));},fillRect(){},getImageData:()=>({data:g.pixels.slice()}),putImageData(){}});return canvas;
    }};
    try {
        const worker={async setParameters(){},async recognize(){return {data:{text:values.shift()}};}};
        const rows=await booking.readRows({img:{width:g.width,height:g.height},worker,status:{},baseDate:'2026-11-03',parseDate:c.readBookingDate,place:c.koreanBookingPlace,terminal:c.bookingAirportTerminal});
        assert.equal(rows.length,3);assert.equal(crops.length,27);
        assert.ok(crops[0][1]+crops[0][3]<crops[9][1]);assert.ok(crops[9][1]+crops[9][3]<crops[18][1]);
        assert.ok(rows.every((row,i)=>row.note.endsWith(`ROW ${i+1}`)));assert.equal(rows[2].date,'2027-01-02');
    } finally {global.document=original;}
});
test('a one-booking screenshot reads NAME from a real cell and shows it separately from the remark', async () => {
    const c=parser(),g=gridImage(1),crops=[];
    const values=['DATE','NAME','17-Dec','THU','15:00','1','Rami Al-Nasir','Example Hotel','Incheon Airport T1','QR859','직불 계좌이체 예정'];
    const original=global.document;
    global.document={createElement:()=>({getContext:()=>({
        drawImage:(...args)=>{if(args.length>3)crops.push(args.slice(1,5));},
        fillRect(){},getImageData:()=>({data:g.pixels.slice()}),putImageData(){}
    })})};
    try {
        const worker={async setParameters(){},async recognize(){return {data:{text:values.shift()}};}};
        const [booked]=await booking.readRows({img:g,worker,baseDate:'2026-12-09',parseDate:c.readBookingDate,place:c.koreanBookingPlace,terminal:c.bookingAirportTerminal});
        assert.deepEqual(crops[6],[311,50,195,94]);
        assert.equal(booked.date,'2026-12-17');assert.equal(booked.time,'15:00');assert.equal(booked.people,'1');
        assert.equal(booked.passengerName,'Rami Al-Nasir');assert.equal(booked.note,'직불 계좌이체 예정');
        assert.match(booked.arrival,/QR859/);
        assert.equal(values.length,0);
        const dom=fakeDOM();global.document=dom.document;
        booking.review([booked],()=>assert.fail('must wait for user submission'));
        assert.equal(dom.nodes.find(n=>n.attributes['aria-label']==='1번째 이름 (Name)').value,'Rami Al-Nasir');
    } finally {global.document=original;}
});
test('two cropped data rows do not drop the first row as if it were a header', async () => {
    const c=parser(),g=gridImage(2,false),original=global.document;
    const values=['Dec','Rami Al-Nasir','','','','','','',''];
    global.document={createElement:()=>({getContext:()=>({drawImage(){},fillRect(){},getImageData:()=>({data:g.pixels.slice()}),putImageData(){}})})};
    try {
        const worker={async setParameters(){},async recognize(){return {data:{text:values.shift()}};}};
        assert.equal(await booking.readRows({img:g,worker,parseDate:c.readBookingDate,place:c.koreanBookingPlace,terminal:c.bookingAirportTerminal}),null);
        assert.equal(values.length,0);
    } finally {global.document=original;}
});
function saveApp(fail=false) {
    const nodes={'f-date':{value:'2026-11-03'},'modal-container':{remove(){}},'auto-input-modal':{remove(){}}};
    let stored;
    const c=vm.createContext({LogritBookingImage:booking,Date,koreanBookingPlace:parser().koreanBookingPlace,db:[{id:'keep',date:'2026-01-01'}],currentEditId:null,currentPhotoRecordId:'draft',calendarPhotoIndex:[],STORAGE_KEY:'db',
        document:{getElementById:id=>nodes[id]},localStorage:{setItem(k,v){if(fail)throw Error('quota');stored=JSON.parse(v);},removeItem(){}},
        newPhotoRecordId:(()=>{let n=0;return ()=>`new-${++n}`;})(),extraEditorChecks:()=>[],render(){},showToast(){}});
    vm.runInContext(html.slice(html.indexOf('        function getExtraChecks('),html.indexOf('        function extraEditorChecks(')),c);
    vm.runInContext('window=globalThis;'+html.slice(html.indexOf('        window.saveImageBookings ='),html.indexOf('        window.openAutoInputModal =')),c);
    return {c,nodes,stored:()=>stored};
}
test('batch save adds independent IDs, preserves existing records and skips repeated imports',()=>{
    const a=saveApp(),rows=[row(),row({2:'19:35'})];a.c.saveImageBookings(rows);
    const saved=a.stored();assert.equal(saved.length,3);assert.equal(saved[0].id,'keep');assert.notEqual(saved[1].id,saved[2].id);
    assert.equal(saved[1].supplier,'미지정');assert.equal(saved[1].amount,0);assert.equal(saved[1].people,4);assert.equal(saved[1].passengerName,rows[0].passengerName);
    a.c.saveImageBookings(rows);assert.equal(a.stored().length,3);
});
test('quota failure leaves DB and reviewable data intact; existing edit form is not replaced',()=>{
    const a=saveApp(true);assert.throws(()=>a.c.saveImageBookings([row()]),/quota/);assert.equal(a.c.db.length,1);
    const b=saveApp();b.c.currentEditId='keep';let removed=false;b.nodes['modal-container'].remove=()=>{removed=true;};
    b.c.saveImageBookings([row()]);assert.equal(removed,false);assert.equal(b.stored()[0].id,'keep');
});
function fakeDOM() {
    const nodes=[];
    function createElement(tag) {
        const node={tag,children:[],style:{},value:'',disabled:false,attributes:{},
            set textContent(value){this.text=value;this.children=[];},get textContent(){return this.text;},
            append(...children){this.children.push(...children);},appendChild(child){this.append(child);},
            setAttribute(k,v){this.attributes[k]=v;},addEventListener(){},focus(){},remove(){this.removed=true;}};
        nodes.push(node);return node;
    }
    return {nodes,document:{createElement,createTextNode:text=>({text}),getElementById:id=>nodes.find(n=>n.id===id && !n.removed),body:createElement('body')}};
}
test('photo review omits the top introduction but retains the source-date hint',()=>{
    const dom=fakeDOM(),original=global.document;global.document=dom.document;
    try {
        booking.review([{...row(),sourceDate:'4-Jan',inferredYear:true}],()=>assert.fail('must wait for registration'));
        assert.ok(!dom.nodes.some(n=>n.textContent?.includes('등록할 일정을 선택하고')));
        assert.ok(dom.nodes.some(n=>n.textContent==='원문 날짜: 4-Jan · 연도 확인'));
        assert.ok(dom.nodes.some(n=>n.textContent==='선택한 1건 등록'));
    } finally {global.document=original;}
});
test('review supports selection, corrections, cancellation and errors before saving',()=>{
    const dom=fakeDOM(),original=global.document;global.document=dom.document;
    try {
        let saved;booking.review([row(),row({2:'19:35'})],rows=>{saved=rows;});
        const form=dom.nodes.find(n=>n.tag==='form'),checkboxes=dom.nodes.filter(n=>n.type==='checkbox');
        checkboxes[1].checked=false;checkboxes[1].onchange();
        assert.equal(dom.nodes.find(n=>n.type==='submit').textContent,'선택한 1건 등록');
        const dates=dom.nodes.filter(n=>n.placeholder==='YYYY-MM-DD');dates[0].value='';
        form.onsubmit({preventDefault(){}});assert.equal(saved,undefined);
        assert.ok(dom.nodes.find(n=>n.attributes.role==='alert').textContent.includes('날짜'));
        const passenger=dom.nodes.find(n=>n.attributes['aria-label']==='1번째 이름 (Name)');
        assert.equal(passenger.tag,'textarea');assert.equal(passenger.value,'Alexandre MILENKOVIC family');
        passenger.value='Jane Kim, Alex Lee, Sam Park';
        dates[0].value='2026-12-13';form.onsubmit({preventDefault(){}});
        assert.equal(saved.length,1);assert.equal(saved[0].date,'2026-12-13');assert.equal(saved[0].passengerName,'Jane Kim, Alex Lee, Sam Park');assert.ok(dom.document.getElementById('booking-image-review')===undefined);
        saved=undefined;booking.review([row(),row()],()=>{saved=true;});
        dom.nodes.filter(n=>n.tag==='button' && n.textContent==='닫기').at(-1).onclick();assert.equal(saved,undefined);
    } finally {global.document=original;}
});
test('empty memo default and numeric people do not defeat retry deduplication',()=>{
    const r={...row(),note:''};assert.equal(booking.freshRows([r],[{...r,note:'내용없음',people:4}]).length,0);
});

test('known English route names and block numbers become Korean while flight codes stay intact',()=>{
    const imported=row({0:'9-Nov',2:'07:10',5:'Busan International Airport',6:'Eurosky, Block 202-1704',7:'VN422'});
    assert.equal(imported.departure,'VN422');
    assert.equal(imported.arrival,'유로스카이 202동 1704호');
    const c=parser();
    assert.equal(c.koreanBookingPlace('Unlisted Hotel'),'Unlisted Hotel');
    assert.equal(c.koreanBookingPlace('EURO SKY,Block 202-1704'),'유로스카이 202동 1704호');
    assert.equal(booking.freshRows([imported],[{...imported,arrival:'Eurosky, Block 202-1704'}],c.koreanBookingPlace).length,0);
});

test('booking rows localize known buildings with a leading unit number',()=>{
    for (const name of ['Mijin Tower Palace', 'Myin Tower Palace']) {
        const imported = row({0:'12-Dec',2:'04:00',5:`#102-1202, ${name}`,6:'Busan International Airport',7:'OZ9782'});
        assert.equal(imported.departure, '미진타워팰리스 102동 1202호');
        assert.equal(imported.arrival, '국제 OZ9782');
        assert.equal(row({6:`#102-1202, ${name}`}).arrival, '미진타워팰리스 102동 1202호');
    }
    assert.equal(parser().koreanBookingPlace('#102-1202, Unlisted Hotel'), '#102-1202, Unlisted Hotel');
});

 test('contact extraction keeps names and separates local and international numbers',()=>{
    assert.deepEqual(booking.splitContact('Takuya YAMASAKI (010-7304-6630)'),{text:'Takuya YAMASAKI',phone:'010-7304-6630'});
    assert.equal(booking.splitContact('연락처: +82 10-7304-6630').phone,'+82 10-7304-6630');
    assert.equal(booking.splitContact('11/25\n07:10\nKE1406\n90000').phone,'');
 });

test('January-only screenshot infers 2027 from November 2026 and checks weekday',()=>{
    const first=row({0:'4-Jan',1:'MON',2:'04:30'});
    const c=parser();
    const second=booking.rowBooking(cells({0:'19-Jan',1:'TUE',2:'19:35'}),'2026-11-25',first.date,c.readBookingDate,c.koreanBookingPlace,c.bookingAirportTerminal);
    assert.equal(first.date,'2027-01-04');assert.equal(second.date,'2027-01-19');
    assert.equal(c.readBookingDate('1/4','2026-11-25'),'2027-01-04');
    assert.equal(c.readBookingDate('4-Jan-2026','2026-11-25'),'2026-01-04');
    assert.equal(c.readBookingDate('9-Nov','2026-11-25'),'2026-11-09');
    assert.equal(row({0:'4-Jan-2026',1:'MON'}).date,'2026-01-04');
    assert.equal(booking.rowBooking(cells({0:'4-Jan',1:'MON'}),'2026-01-01','',c.readBookingDate,c.koreanBookingPlace,c.bookingAirportTerminal).date,'2027-01-04');
});

test('image review saves company and agency separately and sends the amount to sales',()=>{
    const dom=fakeDOM(),original=global.document,app=saveApp();
    global.document=dom.document;
    try {
        booking.review([row({10:'Payment note'}), {...row({2:'19:35'}),pickupCompany:'Pre-filled company'}],app.c.saveImageBookings);
        const companyInputs=dom.nodes.filter(n=>n.attributes['aria-label']?.endsWith('회사명 (Company)'));
        assert.equal(companyInputs.length,2);
        assert.equal(companyInputs[0].type,'text');
        assert.equal(companyInputs[0].value,'');
        assert.equal(companyInputs[1].value,'Pre-filled company');
        companyInputs[0].value='  Example & Co.  ';
        companyInputs[1].value='';
        const agency=dom.nodes.find(n=>n.attributes['aria-label']==='1번째 거래처명 (Client)');
        const amount=dom.nodes.find(n=>n.attributes['aria-label']==='1번째 금액 (₩)');
        assert.equal(agency.value,'');
        assert.equal(amount.value,'');
        agency.value='  Example Agency ';
        amount.value='80,000원';
        const form=dom.nodes.find(n=>n.tag==='form');
        const extra=dom.nodes.find(n=>n.attributes['aria-label']==='2번째 금액 (₩)');
        extra.value='8만';
        form.onsubmit({preventDefault(){}});
        assert.equal(app.stored(),undefined);
        assert.match(dom.nodes.find(n=>n.attributes.role==='alert').textContent,/2번째 일정의 금액/);
        extra.value='';
        form.onsubmit({preventDefault(){}});
        const [existing,first,second]=app.stored();
        assert.equal(existing.id,'keep');
        assert.equal(first.pickupCompany,'Example & Co.');
        assert.equal(first.supplier,'Example Agency');
        assert.equal(first.amount,80000);
        assert.equal(first.note,'Payment note');
        assert.equal(second.pickupCompany,'');
        assert.equal(second.supplier,'미지정');
        assert.equal(second.amount,0);
        const context=vm.createContext({window:{}});
        vm.runInContext(fs.readFileSync(require.resolve('../sales-calendar.js'),'utf8'),context);
        const summary=context.window.renderSalesCalendar(app.stored(),2026,11).split('aria-label="일별 거래처 합계"')[1];
        assert.match(summary,/Example Agency/);
        assert.match(summary,/80,000원/);
        assert.doesNotMatch(summary,/Example &amp; Co/);
        assert.equal(booking.freshRows([{...first,pickupCompany:'Different spelling'}],[first]).length,0);
    } finally {global.document=original;}
});

test('image amount accepts proven whole-won formats and rejects ambiguous or unsafe values',()=>{
    for (const [raw,wanted] of [['',0],[undefined,0],['0',0],['125000',125000],['₩80,000',80000],['−5,000원',-5000],['-1000',-1000]]) {
        assert.equal(booking.readAmount(raw),wanted,raw);
    }
    for (const raw of ['1,2','12.5','1e5','5만원','₩','9007199254740992']) {
        assert.equal(booking.readAmount(raw),null,raw);
    }
});

test('only checked image rows are validated and errors use the original card numbers', () => {
    const dom=fakeDOM(), original=global.document;
    global.document=dom.document;
    try {
        let saved;
        const good=row(), missing={...good,arrival:''};
        const fourth={...good,time:'18:45'};
        booking.review([missing,good,missing,fourth],rows=>{saved=rows;});
        const form=dom.nodes.find(n=>n.tag==='form'), checks=dom.nodes.filter(n=>n.type==='checkbox');
        const error=dom.nodes.find(n=>n.attributes.role==='alert'), submit=()=>form.onsubmit({preventDefault(){}});
        const select=indices=>checks.forEach((c,i)=>{c.checked=indices.includes(i);c.onchange();});
        submit();assert.match(error.textContent,/^1번째 일정의 출발·도착지/);
        select([2]);assert.equal(error.textContent,'');
        submit();assert.match(error.textContent,/^3번째 일정의 출발·도착지/);assert.equal(saved,undefined);
        select([]);submit(); assert.match(error.textContent,/등록할 일정을 선택/);
        select([3]);assert.equal(error.textContent,'');
        submit();assert.equal(saved.length,1);assert.equal(saved[0].time,fourth.time);
    } finally {global.document=original;}
});

test('photo review chooses company and client independently and still permits manual company entry', () => {
    const dom=fakeDOM(), original=global.document, oldStorage=global.localStorage;
    const storage=new Map([['logrit_saved_client_names_v1','["Test Client"]'],['logrit_saved_company_names_v1','["Old Company"]']]);
    global.document=dom.document;
    global.localStorage={getItem:key=>storage.get(key)??null,setItem:()=>assert.fail('no changes to lists during entry')};
    try {
        let saved;
        booking.review([row()],rows=>{saved=rows;});
        const field=label=>dom.nodes.find(n=>n.attributes['aria-label']===label);
        const company=field('1번째 회사명 (Company)'),client=field('1번째 거래처명 (Client)');
        const clientSelect=field('1번째 일정 저장한 거래처 선택');
        const companySelect=field('1번째 일정 저장한 회사 선택');
        assert.equal(dom.nodes.filter(n=>n.tag==='select').length,2);
        assert.deepEqual(companySelect.children.map(o=>o.value),['','Old Company']);
        assert.deepEqual(clientSelect.children.map(o=>o.value),['','Test Client']);
        assert.equal(company.value,'');
        assert.equal(client.value,'');
        client.dispatchEvent=()=>{};
        clientSelect.value='Test Client';clientSelect.onchange();
        assert.equal(client.value,'Test Client');
        assert.equal(company.value,'');
        company.dispatchEvent=()=>{};
        companySelect.value='Old Company';companySelect.onchange();
        assert.equal(company.value,'Old Company');
        assert.equal(client.value,'Test Client');
        company.value='Manual Company';
        dom.nodes.find(n=>n.tag==='form').onsubmit({preventDefault(){}});
        assert.equal(saved[0].supplier,'Test Client');
        assert.equal(saved[0].pickupCompany,'Manual Company');
        assert.ok(html.includes('id="f-pickup-company"'));
        assert.ok(html.includes("mountCompanyPicker?.(document.getElementById('f-pickup-company'),document.getElementById('f-company-picker'))"));
    } finally {
        global.document=original;
        if(oldStorage===undefined)delete global.localStorage;else global.localStorage=oldStorage;
    }
});
test('settings manages the same exact client names used by normal entry and photo review without touching rides or companies', () => {
    const dom=fakeDOM(),original=global.document,oldStorage=global.localStorage;
    const clientKey='logrit_saved_client_names_v1', companyKey='logrit_saved_company_names_v1';
    const rides=JSON.stringify([{supplier:'예전 거래처',amount:80000}]);
    const storage=new Map([[clientKey,JSON.stringify(['예전 거래처'])],[companyKey,JSON.stringify(['예시 회사'])],['rides',rides]]);
    global.document=dom.document;
    global.localStorage={getItem:key=>storage.get(key)??null,setItem:(key,value)=>storage.set(key,value)};
    try {
        const settings=dom.document.createElement('section');
        booking.mountClientListSettings(settings);
        const find=aria=>dom.nodes.filter(n=>n.attributes['aria-label']===aria).at(-1);
        const input=find('추가할 거래처명'), form=settings.children.find(n=>n.tag==='form');
        const submit=value=>{input.value=value;form.onsubmit({preventDefault(){}});};
        assert.ok(find('예전 거래처 목록에서 삭제'));
        submit('  예시  여행  ');assert.equal(input.value,'');
        submit('예시  여행');submit('미지정');submit('   ');
        assert.deepEqual(JSON.parse(storage.get(clientKey)),['예전 거래처','예시  여행']);
        find('예전 거래처 목록에서 삭제').onclick();
        assert.deepEqual(JSON.parse(storage.get(clientKey)),['예시  여행']);
        assert.deepEqual(JSON.parse(storage.get(companyKey)),['예시 회사']);
        assert.equal(storage.get('rides'), rides);

        const normal=dom.document.createElement('input');
        booking.mountClientPicker(normal,dom.document.createElement('div'));
        booking.review([row()],()=>assert.fail('must wait for explicit registration'));
        for (const aria of ['저장한 거래처 선택','1번째 일정 저장한 거래처 선택']) {
            const picker=find(aria);picker.onfocus();
            assert.deepEqual(picker.children.map(n=>n.value),['','예시  여행']);
            assert.equal(picker.value,'');
        }
        assert.equal(normal.value,'');
        assert.equal(find('1번째 거래처명 (Client)').value,'');
        assert.ok(html.includes("mountClientListSettings?.(document.getElementById('client-list-settings'))"));
        assert.ok(html.includes("mountClientPicker?.(document.getElementById('f-supplier'),document.getElementById('f-supplier-picker'))"));
    } finally {
        global.document=original;
        if(oldStorage===undefined)delete global.localStorage;else global.localStorage=oldStorage;
    }
});


test('company settings restores old names and shares changes with both pickers without changing rides or clients', () => {
    const dom=fakeDOM(),original=global.document,oldStorage=global.localStorage;
    const clientKey='logrit_saved_client_names_v1', companyKey='logrit_saved_company_names_v1';
    const rides=JSON.stringify([{pickupCompany:'기존 회사',supplier:'기존 거래처',amount:80000}]);
    const storage=new Map([[clientKey,JSON.stringify(['기존 거래처'])],[companyKey,JSON.stringify(['기존 회사'])],['rides',rides]]);
    global.document=dom.document;
    global.localStorage={getItem:key=>storage.get(key)??null,setItem:(key,value)=>storage.set(key,value)};
    try {
        const settings=dom.document.createElement('section');
        booking.mountCompanyListSettings(settings);
        const find=aria=>dom.nodes.filter(n=>n.attributes['aria-label']===aria).at(-1);
        const input=find('추가할 회사명'), form=settings.children.find(n=>n.tag==='form');
        const submit=value=>{input.value=value;form.onsubmit({preventDefault(){}});};
        const normal=dom.document.createElement('input');
        normal.value='직접 입력';
        normal.dispatchEvent=()=>{};
        booking.mountCompanyPicker(normal,dom.document.createElement('div'));
        booking.review([row()],()=>assert.fail('must wait for explicit registration'));
        assert.ok(find('기존 회사 목록에서 삭제'));
        submit(' 새  회사 ');submit('새  회사');submit('   ');
        assert.deepEqual(JSON.parse(storage.get(companyKey)),['기존 회사','새  회사']);
        find('기존 회사 목록에서 삭제').onclick();
        assert.equal(normal.value,'직접 입력');
        for (const aria of ['저장한 회사 선택','1번째 일정 저장한 회사 선택']) {
            const picker=find(aria);picker.onfocus();
            assert.deepEqual(picker.children.map(n=>n.value),['','새  회사']);
            assert.equal(picker.value,'');
        }
        const normalPicker=find('저장한 회사 선택');
        normalPicker.value='새  회사';normalPicker.onchange();
        find('새  회사 목록에서 삭제').onclick();
        normalPicker.onpointerdown();
        assert.equal(normal.value,'새  회사');
        assert.equal(find('1번째 회사명 (Company)').value,'');
        assert.deepEqual(normalPicker.children.map(n=>n.value),['']);
        assert.match(normalPicker.children[0].textContent,/설정에서 회사/);
        assert.deepEqual(JSON.parse(storage.get(clientKey)),['기존 거래처']);
        assert.equal(storage.get('rides'),rides);
        assert.ok(html.includes("mountCompanyListSettings?.(document.getElementById('company-list-settings'))"));
    } finally {
        global.document=original;
        if(oldStorage===undefined)delete global.localStorage;else global.localStorage=oldStorage;
    }
});

test('contrasty headers tolerate a filter glyph in DATE and still open a single train ride for review',async()=>{
    const c=parser(),g=gridImage(1),original=global.document;
    const values=['DATE Y','NAME','TIME','14-Dec','MON','16:35','1','Example Passenger','Busan KTX Station -> Meet driver in front of Toyoko-Inn Hotel','Hotel Stay On, Geoje','KTX041','프로젝트 매니저'];
    let processed=0;
    global.document={createElement:()=>({getContext:()=>({drawImage(){},fillRect(){},
        getImageData:()=>({data:g.pixels.slice()}),putImageData(){processed++;}
    })})};
    try {
        const worker={async setParameters(){},async recognize(){
            if(values.length>=10) assert.ok(processed===13-values.length,'normalize the header before reading');
            return {data:{text:values.shift()}};
        }};
        const [ride]=await booking.readRows({img:g,worker,baseDate:'2026-12-14',parseDate:c.readBookingDate,place:c.koreanBookingPlace,terminal:c.bookingAirportTerminal});
        assert.equal(ride.date,'2026-12-14');
        assert.equal(ride.time,'16:35');
        assert.equal(ride.people,'1');
        assert.equal(ride.passengerName,'Example Passenger');
        assert.equal(ride.departure,'부산역 토요코인 호텔 앞');
        assert.equal(ride.arrival,'거제 호텔 스테이온');
        assert.equal(ride.note,'프로젝트 매니저');
        assert.equal(ride.contactPhone,'');
        assert.equal(values.length,0);
    } finally {global.document=original;}
});

test('failed table reading does not put OCR headings into the schedule memo',async()=>{
    const app=vm.createContext({LogritBookingImage:{...booking,async readRows(){return null;}},createImageBitmap:async()=>({width:1846}),
        readBookingDate(){},koreanBookingPlace(){},bookingAirportTerminal(){},parseAutoInputText:(...args)=>calls.push(args),
        document:{getElementById:id=>id==='auto-image-status'?status:{value:'2026-12-14'}},console});
    const status={textContent:''};
    const calls=[];
    const file={};
    let input='DATE\nDAY\nTIME\nNAME\nFROM\nTO\nDRIVERINFO\nREMARK\nPAX NO\nFLIGHT FLTTIME';
    app.Tesseract={async createWorker(){return {async setParameters(){},async recognize(){return {data:{text:input}};},async terminate(){}};}};
    vm.runInContext('window=globalThis;'+html.slice(html.indexOf('        window.handleAutoInputImage ='),html.indexOf('        // In-page date selection')),app);
    await app.handleAutoInputImage({target:{files:[file]}});
    assert.match(status.textContent,/배차표의 칸을 구분하지 못했어요/);
    assert.equal(calls.length,0);
    input='12/14 16:35\n부산역\n호텔';
    await app.handleAutoInputImage({target:{files:[file]}});
    assert.equal(calls.length,1);
    assert.equal(calls[0][0],input);
});

test('photo checklist saves edited and completed items per selected ride only',()=>{
    const dom=fakeDOM(), original=global.document,app=saveApp();
    global.document=dom.document;
    const field=name=>dom.nodes.find(n=>n.attributes['aria-label']===name);
    try {
        booking.review([row(),row({2:'19:35'}),row({2:'20:40'})],app.c.saveImageBookings);
        const add=(i)=>field(i+'번째 일정 확인 항목 추가').onclick();
        add(1);add(1);add(1);add(2);add(3);
        field('1번째 일정 확인 항목 1 문구').value='  카시트 확인  ';
        field('1번째 일정 확인 항목 1 완료').checked=true;
        field('1번째 일정 확인 항목 2 문구').value='삭제 대상';
        field('1번째 일정 확인 항목 2 삭제').onclick();
        field('2번째 일정 확인 항목 1 문구').value='짐 확인';
        field('3번째 일정 확인 항목 1 문구').value='등록 제외';
        // The first three checkboxes are not necessarily selection controls:
        // take the selector from the card's legend, not the checklist.
        const cards=dom.nodes.filter(n=>n.tag==='fieldset');
        cards[2].children[0].children[0].children[0].checked=false;
        assert.equal(app.stored(),undefined);
        dom.nodes.find(n=>n.tag==='form').onsubmit({preventDefault(){}});
        const saved=app.stored();
        assert.equal(saved.length,3);
        assert.deepEqual(saved[0],{id:'keep',date:'2026-01-01'});
        assert.deepEqual(saved[1].extraChecks,[{label:'카시트 확인',done:true}]);
        assert.deepEqual(saved[2].extraChecks,[{label:'짐 확인',done:false}]);
        assert.equal(saved[1].note,'HL');
    } finally {global.document=original;}
});

test('photo imports known English places into Korean route fields without altering the flight or guessing unknown places',()=>{
    const pickup='옥포 엘크루 랜드마크 104동 2003호';
    const c=parser(),app=saveApp(),dom=fakeDOM(),original=global.document;
    global.document=dom.document;
    try {
        assert.equal(c.koreanBookingPlace('Okpo Elcru Landmark, Building 104, Unit 2003'),pickup);
        assert.equal(c.koreanBookingPlace('#104-2003,Okpo Elcru Landmark'),pickup);
        assert.equal(c.koreanBookingPlace('#104-2003, Unlisted Complex'),'#104-2003, Unlisted Complex');
        assert.equal(c.koreanBookingPlace('국내 KE1828'),'국내 KE1828');
        assert.equal(c.koreanBookingPlace('KE1828'),'KE1828');
        assert.equal(c.koreanBookingPlace('Domestic Terminal KE1828'),'국내 KE1828');
        const imported=row({5:'#104-2003, Okpo Elcru Landmark',6:'Gimhae Airport Domestic Terminal',7:'KE1828'});
        assert.equal(imported.departure,pickup);
        assert.equal(imported.arrival,'국내 KE1828');
        booking.review([imported],app.c.saveImageBookings);
        assert.equal(dom.nodes.find(n=>n.attributes['aria-label']==='1번째 출발지').value,pickup);
        assert.equal(dom.nodes.find(n=>n.attributes['aria-label']==='1번째 도착지').value,'국내 KE1828');
        assert.equal(app.stored(),undefined);
        dom.nodes.find(n=>n.tag==='form').onsubmit({preventDefault(){}});
        assert.equal(app.stored()[1].departure,pickup);
        assert.equal(app.stored()[1].arrival,'국내 KE1828');
        assert.deepEqual(app.stored()[0],{id:'keep',date:'2026-01-01'});
        assert.equal(booking.freshRows([imported],[{...imported,departure:'#104-2003, Okpo Elcru Landmark'}],c.koreanBookingPlace).length,0);
    } finally {global.document=original;}
});
