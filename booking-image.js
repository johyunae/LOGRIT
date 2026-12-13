(function (root) {
    'use strict';
    const fields = [
        ['date', '날짜', 'date'], ['time', '시간', 'time'], ['people', '인원', 'number'],
        ['passengerName', '이름 (Name)', 'textarea'], ['contactPhone', '연락처 (Contact)', 'tel'],
        ['pickupCompany', '회사명 (Company)', 'text'], ['supplier', '거래처명 (Client)', 'text'],
        ['amount', '금액 (₩)', 'text'],
        ['departure', '출발지', 'text'], ['arrival', '도착지', 'text'], ['note', '메모', 'textarea']
    ];
    function splitContact(value) {
        const phones=[];
        const text=String(value || '').replace(/(?<![\d])(?:\+\d{1,3}[ .-]?)?(?:0\d{1,2}|[1-9]\d{1,3})[ .-]?\d{3,4}[ .-]?\d{4}(?!\d)/g, phone=>{
            if(!phones.includes(phone.trim()))phones.push(phone.trim());
            return '';
        }).replace(/\(\s*\)/g,'').replace(/(?:연락처|전화번호|전화|휴대폰|mobile|phone|tel|contact)\s*[:：]?\s*(?=$|\n)/gi,'').replace(/[ \t]+/g,' ').trim();
        return {text, phone:phones.join(', ')};
    }
    function lines(size, count, isDark) {
        const found = [];
        for (let p = 0; p < size; p++) {
            let dark = 0;
            for (let q = 0; q < count; q++) if (isDark(p, q)) dark++;
            if (dark / count >= .85) {
                if (!found.length || p - found[found.length - 1].end > 2) found.push({start:p, end:p});
                else found[found.length - 1].end = p;
            }
        }
        return found.map(line => Math.round((line.start + line.end) / 2));
    }
    function detectTable(pixels, width, height) {
        const dark = (x, y) => {
            const p = (y * width + x) * 4;
            return pixels[p + 3] > 100 && Math.max(pixels[p], pixels[p+1], pixels[p+2]) < 100;
        };
        const ys = lines(height, width, (y, x) => dark(x, y));
        const xs = lines(width, height, (x, y) => dark(x, y));
        // An unbordered outside edge is common in cropped screenshots.
        if (xs.length && xs[0] > 3) xs.unshift(0);
        if (xs.length && width - xs[xs.length-1] > 3) xs.push(width-1);
        if (ys.length && ys[0] > 3) ys.unshift(0);
        if (ys.length && height - ys[ys.length-1] > 3) ys.push(height-1);
        if (![11,12].includes(xs.length-1) || ys.length < 2) return null;
        // A cropped single booking has outer borders but no header row.
        const firstRow = ys.length === 2 ? 0 : 1;
        const rows = ys.slice(firstRow,-1).map((top, i) => ({top:top+2, bottom:ys[firstRow+i+1]-2}));
        if (rows.some(row => row.bottom - row.top < 12)) return null;
        return {xs, rows, headerBottom:firstRow ? ys[1] : null,
            singleRowHeader:ys.length === 3 ? {top:ys[0]+2, bottom:ys[1]-2} : null};
    }
    function rowBooking(cells, baseDate, previousDate, parseDate, place, terminal) {
        let date = parseDate(cells[0], baseDate);
        const explicitYear = /20\d{2}/.test(cells[0]);
        // December -> January in a chronological table crosses the year boundary.
        if (!explicitYear && date && previousDate) {
            const oldMonth = Number(previousDate.slice(5,7));
            const month = Number(date.slice(5,7));
            const year = Number(previousDate.slice(0,4)) + (oldMonth >= 10 && month <= 2 ? 1 : 0);
            date = parseDate(cells[0], `${year}-01-01`, false);
        }
        // Use the DAY column to check an inferred year, never overriding a printed year.
        const weekdays = ['SUN','MON','TUE','WED','THU','FRI','SAT'];
        const weekday = weekdays.indexOf(String(cells[1] || '').trim().slice(0,3).toUpperCase());
        if (!explicitYear && date && weekday >= 0) {
            const year = Number(date.slice(0,4));
            if (new Date(date+'T12:00:00').getDay() !== weekday) {
                const candidates = [year+1, year-1].map(y=>parseDate(cells[0], `${y}-01-01`, false))
                    .filter(d=>d && new Date(d+'T12:00:00').getDay() === weekday);
                if (candidates.length === 1) date = candidates[0];
            }
        }
        const flight = (cells[7] || '').replace(/\s+/g,'').toUpperCase();
        const flightOK = /^(?:[A-Z][A-Z0-9]|[0-9][A-Z])\d{2,5}$/.test(flight) ? flight : '';
        const airport = value => /airport|공항|국제|국내/i.test(value);
        const timeMatch = (cells[2] || '').match(/^\s*([01]?\d|2[0-3])[:：]([0-5]\d)\s*$/);
        const name = splitContact(cells[4]).text;
        const extra = name.match(/\+\s*(\d{1,2})\s*$/);
        const count = (cells[3] || '').match(/^\s*(\d{1,3})\s*(?:명|pax)?\s*$/i);
        const people = count ? count[1] : name ? (extra ? String(Number(extra[1])+1) : '1') : '';
        return {
            date, sourceDate:cells[0], inferredYear:!explicitYear,
            time:timeMatch ? timeMatch[1].padStart(2,'0')+':'+timeMatch[2] : '', people,
            departure:airport(cells[5]) ? flightOK : place(cells[5]),
            arrival:airport(cells[6]) ? [terminal(cells[6]),flightOK].filter(Boolean).join(' ') : place(cells[6]),
            passengerName:splitContact(cells[4]).text,
            contactPhone:splitContact([cells[4],cells[10]].filter(Boolean).join('\n')).phone,
            note:splitContact(cells[10]).text
        };
    }
    async function readRows({img, worker, status, baseDate, parseDate, place, terminal}) {
        const canvas = document.createElement('canvas');
        canvas.width = img.width; canvas.height = img.height;
        const ctx = canvas.getContext('2d', {willReadFrequently:true});
        ctx.drawImage(img,0,0);
        const grid = detectTable(ctx.getImageData(0,0,img.width,img.height).data,img.width,img.height);
        if (!grid) return null;
        async function readCell(row, ci, header = false) {
            const left=grid.xs[ci]+2, width=grid.xs[ci+1]-left-2, height=row.bottom-row.top;
            const scale=Math.min(4,2500/Math.max(width,height));
            const crop=document.createElement('canvas');
            crop.width=Math.ceil(width*scale)+32; crop.height=Math.ceil(height*scale)+32;
            const cropCtx=crop.getContext('2d');
            cropCtx.fillStyle='#fff';cropCtx.fillRect(0,0,crop.width,crop.height);
            cropCtx.drawImage(img,left,row.top,width,height,16,16,width*scale,height*scale);
            // Isolate colored remarks and sharpen tiny flight codes in a one-row screenshot.
            const smallFlight = ci === 7 && grid.singleRowHeader && height < 80;
            if (!header && (ci === 10 || smallFlight)) {
                const data=cropCtx.getImageData(0,0,crop.width,crop.height);
                for(let p=0;p<data.data.length;p+=4){
                    const d = data.data, dark = Math.max(d[p],d[p+1],d[p+2]) < (smallFlight ? 175 : 160);
                    const ink = dark || ci === 10 && d[p]>110 && d[p]>d[p+1]*1.5 && d[p]>d[p+2]*1.4;
                    d[p]=d[p+1]=d[p+2]=ink?0:255;
                }
                cropCtx.putImageData(data,0,0);
            }
            await worker.setParameters({tessedit_pageseg_mode:header || [0,2,3,7].includes(ci)?'7':'6',
                tessedit_char_whitelist:header?'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz':ci===2?'0123456789:：':ci===3?'0123456789':ci===7?'0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ ':''});
            const result=await worker.recognize(crop);
            return (result?.data?.text || '').replace(/\s+/g,' ').trim();
        }
        // Three horizontal rules can mean a header and one booking, or two
        // cropped data rows. Only take the single-row table path when the
        // top row really contains booking headers in their expected columns.
        if (grid.singleRowHeader) {
            const header = grid.singleRowHeader;
            if (header.bottom - header.top < 12) return null;
            let matches = 0;
            for (const [ci, label] of [[0,'DATE'],[4,'NAME'],[2,'TIME']]) {
                const value = await readCell(header, ci, true);
                if (value.toUpperCase() === label) matches++;
                if (matches >= 2) break;
            }
            if (matches < 2) return null;
        }
        const bookings = [];
        for (let r=0; r<grid.rows.length; r++) {
            const row = grid.rows[r], cells = Array(11).fill('');
            for (const ci of [0,1,2,3,4,5,6,7,10]) {
                if (status) status.textContent = `일정 ${r+1}/${grid.rows.length}건 읽는 중…`;
                cells[ci] = await readCell(row, ci);
            }
            // Keep every detected row, even if OCR failed; the user can correct its blank fields.
            bookings.push(rowBooking(cells,baseDate,bookings[bookings.length-1]?.date,parseDate,place,terminal));
        }
        return bookings;
    }
    function readAmount(value) {
        const text = String(value ?? '').trim().replace(/^₩\s*/, '').replace(/\s*원$/, '').trim().replace(/^−/, '-');
        if (!text) return String(value ?? '').trim() ? null : 0;
        if (!/^-?(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(text)) return null;
        const amount = Number(text.replace(/,/g,''));
        return Number.isSafeInteger(amount) ? amount || 0 : null;
    }
    function validate(bookings, rowNumbers = []) {
        if (!bookings.length) throw new Error('등록할 일정을 선택해 주세요.');
        bookings.forEach((row,index)=>{
            const rowNumber = rowNumbers[index] ?? index + 1;
            const d=new Date(row.date+'T12:00:00');
            if (!/^\d{4}-\d{2}-\d{2}$/.test(row.date) || !Number.isFinite(d.getTime()) ||
                d.getFullYear()!==Number(row.date.slice(0,4)) || d.getMonth()+1!==Number(row.date.slice(5,7)) || d.getDate()!==Number(row.date.slice(8)))
                throw new Error(`${rowNumber}번째 일정의 날짜를 확인해 주세요.`);
            if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(row.time)) throw new Error(`${rowNumber}번째 일정의 시간을 확인해 주세요.`);
            if (!row.departure.trim() || !row.arrival.trim()) throw new Error(`${rowNumber}번째 일정의 출발·도착지를 확인해 주세요.`);
            if (!/^\d{1,3}$/.test(String(row.people)) || Number(row.people)<1) throw new Error(`${rowNumber}번째 일정의 인원을 확인해 주세요.`);
            if (readAmount(row.amount) === null) throw new Error(`${rowNumber}번째 일정의 금액을 원 단위 숫자로 입력해 주세요.`);
        });
        return bookings;
    }
    function key(row, place = value => value) {
        return JSON.stringify([row.date,row.time,place(row.departure),place(row.arrival),String(Number(row.people)),/^(?:내용없음|내용 없음)$/.test(row.note)?'':row.note,row.passengerName]
            .map(value=>String(value||'').trim().replace(/\s+/g,' ')));
    }
    function freshRows(rows, existing, place = value => value) {
        const seen=new Set(existing.map(row=>key(row,place)));
        return rows.filter(row=>{
            const currentKey=key(row,place);
            // Older image imports stored the passenger name on the first line of the memo.
            const legacyKey=row.passengerName && key({
                ...row, passengerName:'', note:[row.passengerName,row.note].filter(Boolean).join('\n')
            },place);
            if(seen.has(currentKey) || (legacyKey && seen.has(legacyKey)))return false;
            seen.add(currentKey);
            return true;
        });
    }
    const savedNames = {
        supplier:{label:'거래처', key:'logrit_saved_client_names_v1'},
        pickupCompany:{label:'회사', key:'logrit_saved_company_names_v1'}
    };
    function readSavedNames(storage, key) {
        const values = JSON.parse(storage.getItem(key) || '[]');
        return Array.isArray(values) ? [...new Set(values.filter(value => typeof value === 'string')
            .map(value => value.trim()).filter(Boolean))] : [];
    }
    function updateSavedNames(storage, field, rawName, adding) {
        const {key} = savedNames[field];
        const name = rawName.trim();
        if (!name || field === 'supplier' && name === '미지정') return 'invalid';
        const values = readSavedNames(storage,key);
        if (adding && values.includes(name)) return 'duplicate';
        if (!adding && !values.includes(name)) return 'missing';
        storage.setItem(key,JSON.stringify(adding ? [...values,name] : values.filter(value=>value!==name)));
        return 'changed';
    }
    function mountClientListSettings(container) {
        if (!container) return;
        const form=document.createElement('form');
        form.className='flex items-stretch gap-2';
        const input=document.createElement('input');
        input.type='text';
        input.autocomplete='off';
        input.className='input-field flex-1 min-w-0';
        input.placeholder='거래처명 입력';
        input.setAttribute('aria-label','추가할 거래처명');
        const add=document.createElement('button');
        add.type='submit';
        add.className='btn-copy px-4 rounded-xl font-bold shrink-0';
        add.textContent='추가';
        form.append(input,add);
        const message=document.createElement('p');
        message.className='text-xs text-dim';
        message.setAttribute('role','status');
        const list=document.createElement('ul');
        list.className='space-y-2';
        list.setAttribute('aria-label','저장한 거래처 목록');
        function refresh() {
            list.textContent='';
            let values;
            try {values=readSavedNames(root.localStorage,savedNames.supplier.key);}
            catch (_) {message.textContent='저장한 거래처를 불러오지 못했어요.';return;}
            if (!values.length) {
                const empty=document.createElement('li');
                empty.className='text-sm text-dim';
                empty.textContent='저장한 거래처가 없어요.';
                list.appendChild(empty);
                return;
            }
            for (const name of values) {
                const row=document.createElement('li'), label=document.createElement('span'), remove=document.createElement('button');
                row.className='flex items-center justify-between gap-3 bg-sub rounded-xl px-3 py-2';
                label.className='min-w-0 break-words';
                label.textContent=name;
                remove.type='button';
                remove.className='shrink-0 rounded-xl px-3 py-2 text-sm font-bold text-red-400';
                remove.textContent='삭제';
                remove.setAttribute('aria-label',name+' 목록에서 삭제');
                remove.onclick=()=>changeList(name,false);
                row.append(label,remove);
                list.appendChild(row);
            }
        }
        function changeList(name, adding) {
            let result;
            try {result=updateSavedNames(root.localStorage,'supplier',name,adding);}
            catch (_) {message.textContent='거래처 목록을 저장하지 못했어요.';return;}
            if (result==='invalid') {message.textContent='거래처 이름을 입력해 주세요.';return;}
            if (result==='duplicate') {message.textContent='이미 저장한 거래처예요.';return;}
            if (adding) input.value='';
            message.textContent=adding ? '거래처를 저장했어요.' : '목록에서만 삭제했어요.';
            refresh();
            if (!adding) add.focus();
        }
        form.onsubmit=event=>{event.preventDefault();changeList(input.value,true);};
        container.append(form,message,list);
        refresh();
    }
    function mountClientPicker(input, container, prefix = '') {
        if (!input || !container) return;
        const key=savedNames.supplier.key;
        const control=document.createElement('div');
        control.className='relative grid place-items-center w-11 shrink-0 rounded-xl focus-within:ring-2 focus-within:ring-indigo-400';
        control.style.cssText='min-height:44px;height:100%;min-width:44px';
        const icon=document.createElement('span');
        icon.setAttribute('aria-hidden','true');
        icon.className='text-dim pointer-events-none';
        icon.style.cssText='width:10px;height:10px;border:solid currentColor;border-width:0 2px 2px 0;transform:translateY(-2px) rotate(45deg)';
        const select=document.createElement('select');
        select.setAttribute('aria-label',prefix+'저장한 거래처 선택');
        select.style.cssText='position:absolute;inset:0;width:100%;height:100%;opacity:0;cursor:pointer';
        const getNames=()=>{
            try {return readSavedNames(root.localStorage,key);}
            catch (_) {return [];}
        };
        let shown;
        function refresh() {
            const values=getNames(), signature=JSON.stringify(values);
            if (shown===signature) return;
            shown=signature;
            select.textContent='';
            for (const name of ['',...values]) {
                const option=document.createElement('option');
                option.value=name;
                option.textContent=name || (values.length ? '저장한 거래처 고르기' : '설정에서 거래처를 추가해 주세요');
                select.appendChild(option);
            }
            select.value='';
        }
        select.onfocus=select.onpointerdown=refresh;
        select.oninput=event=>event.stopPropagation();
        select.onchange=()=>{
            const name=select.value;
            select.value='';
            if (!name || !getNames().includes(name)) {refresh();return;}
            input.value=name;
            input.dispatchEvent(new Event('input',{bubbles:true}));
        };
        control.append(icon,select);
        container.appendChild(control);
        refresh();
    }
    function mountNameChooser(input, field, container, prefix = '') {
        const config = savedNames[field];
        if (!config || !input || !container) return;
        const {label,key} = config;
        const details = document.createElement('details');
        details.className='text-sm mb-2';
        const summary = document.createElement('summary');
        summary.className='cursor-pointer text-dim px-1 py-2';
        summary.textContent=label+' 목록';
        const select=document.createElement('select');
        select.className='input-field';
        select.setAttribute('aria-label',prefix+'저장한 '+label+' 선택');
        select.oninput=event=>event.stopPropagation();
        const buttons=document.createElement('div');
        buttons.className='flex flex-wrap gap-2 mt-2';
        const add=document.createElement('button'), remove=document.createElement('button');
        add.type=remove.type='button';
        add.className=remove.className='btn-copy px-3 py-2 rounded-xl';
        add.textContent='이름 저장';remove.textContent='목록에서 빼기';
        add.setAttribute('aria-label',prefix+'현재 '+label+' 이름 저장');
        remove.setAttribute('aria-label',prefix+'현재 '+label+' 이름을 목록에서 빼기');
        const message=document.createElement('p');
        message.className='text-xs text-dim';
        message.setAttribute('role','status');
        function refresh() {
            let values=[];
            try {values=readSavedNames(root.localStorage,key);}
            catch (_) {message.textContent='저장한 이름을 불러오지 못했어요.';}
            select.textContent='';
            for (const value of ['',...values]) {
                const option=document.createElement('option');
                option.value=value;
                option.textContent=value || (values.length ? '저장한 이름 고르기' : '저장한 이름 없음');
                select.appendChild(option);
            }
            select.value='';
            remove.disabled=!values.includes(input.value.trim());
        }
        function changeList(adding) {
            try {
                const result=updateSavedNames(root.localStorage,field,input.value,adding);
                if (result==='invalid') {message.textContent=label+' 이름을 먼저 입력해 주세요.';return;}
                if (result==='duplicate') {message.textContent='이미 목록에 있어요.';return;}
                message.textContent=adding ? '목록에 저장했어요.' : '목록에서만 뺐어요.';
                refresh();
            } catch (_) {
                message.textContent='이 기기에 목록을 저장하지 못했어요.';
            }
        }
        select.onchange=()=>{
            const value=select.value;
            if (!value) return;
            try {
                if (!readSavedNames(root.localStorage,key).includes(value)) {refresh();return;}
            } catch (_) {refresh();return;}
            input.value=value;
            details.open=false;
            message.textContent='';
            refresh();
            input.dispatchEvent(new Event('input',{bubbles:true}));
        };
        details.ontoggle=()=>{if(details.open){message.textContent='';refresh();}};
        select.onfocus=refresh;
        input.addEventListener('input',()=>{if(details.open)refresh();});
        add.onclick=()=>changeList(true);
        remove.onclick=()=>changeList(false);
        buttons.append(add,remove);
        details.append(summary,select,buttons,message);
        container.appendChild(details);
        return details;
    }
    function review(bookings, save) {
        document.getElementById('booking-image-review')?.remove();
        const overlay=document.createElement('div');
        overlay.id='booking-image-review';overlay.className='fixed inset-0 bg-black/70 z-[350] flex items-end';
        overlay.setAttribute('role','dialog');overlay.setAttribute('aria-modal','true');overlay.setAttribute('aria-label','이미지 일정 확인');
        const panel=document.createElement('div');panel.className='bg-modal text-important w-full max-w-md mx-auto rounded-t-3xl p-5';
        panel.style.cssText='max-height:92dvh;display:flex;flex-direction:column';overlay.appendChild(panel);
        const heading=document.createElement('div');heading.className='flex justify-between items-center mb-2';
        const title=document.createElement('h3');title.className='text-xl font-black';title.textContent=`이미지 일정 ${bookings.length}건`;
        const close=document.createElement('button');close.type='button';close.textContent='닫기';close.onclick=()=>overlay.remove();
        heading.append(title,close);panel.appendChild(heading);
        const help=document.createElement('p');help.className='text-sm text-dim mb-3';
        help.textContent='등록할 일정을 선택하고 날짜·시간·출발·도착을 확인해 주세요. 연도가 없는 날짜는 기준 날짜와 표의 요일을 확인하며, 연말에 읽은 1·2월은 다음 해로 표시합니다.';
        panel.appendChild(help);
        const form=document.createElement('form');form.style.cssText='display:flex;flex-direction:column;min-height:0';panel.appendChild(form);
        const list=document.createElement('div');list.style.cssText='overflow-y:auto;min-height:0';form.appendChild(list);
        const editors=bookings.map((booking,index)=>{
            const card=document.createElement('fieldset');card.className='border border-custom rounded-2xl p-3 mb-3';
            const legend=document.createElement('legend');const label=document.createElement('label');label.className='flex items-center gap-2 font-bold';
            const selected=document.createElement('input');selected.type='checkbox';selected.checked=true;selected.style.cssText='width:20px;height:20px';
            label.append(selected,document.createTextNode(`${index+1}번째 일정`));legend.appendChild(label);card.appendChild(legend);
            const source=document.createElement('p');source.className='text-xs text-dim mb-2';source.textContent=`원문 날짜: ${booking.sourceDate || '읽지 못함'}${booking.inferredYear?' · 연도 확인':''}`;card.appendChild(source);
            const inputs={};
            fields.forEach(([name,text,type])=>{
                const wrap=document.createElement('label');wrap.className='block text-sm mb-2';wrap.appendChild(document.createTextNode(text));
                const input=document.createElement(type==='textarea'?'textarea':'input');
                // Editable text also works in Android WebViews without a native date picker.
                if(type!=='textarea')input.type=type==='date'?'text':type;
                if(type==='date')input.placeholder='YYYY-MM-DD';
                if(type==='number'){input.min='1';input.max='999';}
                if(name==='amount'){input.inputMode='decimal';input.placeholder='예: 80,000';}
                input.className='input-field';input.value=booking[name]||'';input.setAttribute('aria-label',`${index+1}번째 ${text}`);
                if(type==='textarea')input.rows=3;
                if(type==='date'){
                    const row=document.createElement('div');
                    row.className='flex items-stretch gap-2';
                    input.style.cssText='flex:1;min-width:0';
                    const calendar=document.createElement('span');
                    calendar.className='input-field';
                    calendar.style.cssText='position:relative;display:grid;place-items:center;width:48px;flex:none;padding:0';
                    const icon=document.createElement('span');
                    icon.textContent='📅';
                    icon.setAttribute('aria-hidden','true');
                    const picker=document.createElement('input');
                    picker.type='date';
                    picker.setAttribute('aria-label',`${index+1}번째 일정 달력에서 날짜 선택`);
                    picker.style.cssText='position:absolute;inset:0;width:100%;height:100%;opacity:0';
                    picker.value=input.value;
                    input.addEventListener('input',()=>{picker.value=input.value;});
                    picker.addEventListener('change',()=>{if(picker.value)input.value=picker.value;});
                    calendar.append(icon,picker);
                    row.append(input,calendar);
                    wrap.appendChild(row);
                } else if (name==='supplier') {
                    const clientRow=document.createElement('div');
                    clientRow.className='flex items-end gap-1 mb-2';
                    wrap.className='block text-sm flex-1 min-w-0';
                    wrap.appendChild(input);clientRow.appendChild(wrap);
                    mountClientPicker(input,clientRow,`${index+1}번째 일정 `);
                    card.appendChild(clientRow);inputs[name]=input;
                    return;
                } else {
                    wrap.appendChild(input);
                }
                if (name==='departure' || name==='arrival') {
                    const hint=document.createElement('span');hint.className='block text-xs text-dim';
                    const updateHint=()=>{
                        const value=input.value.replace(/^(?:국제|국내)\s*/, '').trim();
                        hint.textContent=/[a-z]/i.test(value) && !/^(?:[A-Z][A-Z0-9]|[0-9][A-Z])\d{2,5}$/i.test(value)
                            ? '영문 장소명 확인' : '';
                    };
                    updateHint();input.addEventListener('input',updateHint);wrap.appendChild(hint);
                }
                card.appendChild(wrap);inputs[name]=input;
                if (name==='pickupCompany') mountNameChooser(input,name,card,`${index+1}번째 일정 `);
            });
            list.appendChild(card);return {selected,inputs,rowNumber:index+1};
        });
        const error=document.createElement('p');error.className='text-sm text-red-400 my-2';error.setAttribute('role','alert');form.appendChild(error);
        const submit=document.createElement('button');submit.type='submit';submit.className='btn-primary w-full shrink-0';
        const updateCount=()=>{submit.textContent=`선택한 ${editors.filter(editor=>editor.selected.checked).length}건 등록`;};
        editors.forEach(editor=>{editor.selected.onchange=()=>{error.textContent='';updateCount();};});updateCount();form.appendChild(submit);
        form.noValidate=true;
        form.onsubmit=event=>{
            event.preventDefault();if(submit.disabled)return;
            try {
                const chosen=editors.filter(editor=>editor.selected.checked);
                const selected=chosen.map(editor=>Object.fromEntries(fields.map(([name])=>[name,editor.inputs[name].value.trim()])));
                validate(selected, chosen.map(editor=>editor.rowNumber));submit.disabled=true;
                save(selected);overlay.remove();
            } catch(err) {error.textContent=err.message;submit.disabled=false;}
        };
        document.body.appendChild(overlay);close.focus();
    }
    const api={splitContact,detectTable,rowBooking,readRows,readAmount,validate,key,freshRows,review,mountNameChooser,mountClientPicker,mountClientListSettings};
    if(typeof module!=='undefined' && module.exports)module.exports=api;
    else root.LogritBookingImage=api;
})(typeof window!=='undefined'?window:globalThis);
