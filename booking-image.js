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
            if (header || ci === 10 || smallFlight) {
                const data=cropCtx.getImageData(0,0,crop.width,crop.height);
                for(let p=0;p<data.data.length;p+=4){
                    const d = data.data, dark = Math.max(d[p],d[p+1],d[p+2]) < (header ? 120 : smallFlight ? 175 : 160);
                    const ink = dark || !header && ci === 10 && d[p]>110 && d[p]>d[p+1]*1.5 && d[p]>d[p+2]*1.4;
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
            for (const [ci, label] of [[0,'DATE'],[4,'NAME'],[2,'TIME'],[1,'DAY'],[3,'PAXNO'],[5,'FROM'],[6,'TO'],[7,'FLIGHT'],[10,'REMARK']]) {
                const value = await readCell(header, ci, true);
                if (value.replace(/\s+/g,'').toUpperCase() === label) matches++;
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
    function looksLikeDispatchTable(text) {
        const tokens=new Set((String(text || '').toUpperCase().match(/[A-Z]+/g) || []));
        const headings=['DATE','DAY','TIME','NAME','FROM','TO','PAX','FLIGHT','REMARK'];
        return tokens.has('DATE') && (tokens.has('PAX') || tokens.has('REMARK') || tokens.has('FLIGHT'))
            && headings.filter(word=>tokens.has(word)).length >= 5;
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
    const nameLists = {
        client:{key:'logrit_saved_client_names_v1', label:'거래처', rejectUnassigned:true},
        company:{key:'logrit_saved_company_names_v1', label:'회사'}
    };
    function readSavedNames(storage, key) {
        const values = JSON.parse(storage.getItem(key) || '[]');
        return Array.isArray(values) ? [...new Set(values.filter(value => typeof value === 'string')
            .map(value => value.trim()).filter(Boolean))] : [];
    }
    function updateSavedNames(storage, {key,rejectUnassigned}, rawName, adding) {
        const name = rawName.trim();
        if (!name || (rejectUnassigned && name === '미지정')) return 'invalid';
        const values = readSavedNames(storage,key);
        if (adding && values.includes(name)) return 'duplicate';
        if (!adding && !values.includes(name)) return 'missing';
        storage.setItem(key,JSON.stringify(adding ? [...values,name] : values.filter(value=>value!==name)));
        return 'changed';
    }
    function mountNameListSettings(container, config) {
        if (!container) return;
        const {key,label:kind}=config;
        const form=document.createElement('form');
        form.className='flex items-stretch gap-2';
        const input=document.createElement('input');
        input.type='text';
        input.autocomplete='off';
        input.className='input-field flex-1 min-w-0';
        input.placeholder=kind+'명 입력';
        input.setAttribute('aria-label','추가할 '+kind+'명');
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
        list.setAttribute('aria-label','저장한 '+kind+' 목록');
        function refresh() {
            list.textContent='';
            let values;
            try {values=readSavedNames(root.localStorage,key);}
            catch (_) {message.textContent='저장한 '+kind+' 목록을 불러오지 못했어요.';return;}
            if (!values.length) {
                const empty=document.createElement('li');
                empty.className='text-sm text-dim';
                empty.textContent='저장한 '+kind+' 이름이 없어요.';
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
            try {result=updateSavedNames(root.localStorage,config,name,adding);}
            catch (_) {message.textContent=kind+' 목록을 저장하지 못했어요.';return;}
            if (result==='invalid') {message.textContent=kind+' 이름을 입력해 주세요.';return;}
            if (result==='duplicate') {message.textContent='이미 저장한 이름이에요.';return;}
            if (adding) input.value='';
            message.textContent=adding ? '이름을 저장했어요.' : '목록에서만 삭제했어요.';
            refresh();
            if (!adding) add.focus();
        }
        form.onsubmit=event=>{event.preventDefault();changeList(input.value,true);};
        container.append(form,message,list);
        refresh();
    }
    function mountNamePicker(input, container, {key,label}, prefix = '') {
        if (!input || !container) return;
        const control=document.createElement('div');
        control.className='relative grid place-items-center w-11 shrink-0 rounded-xl focus-within:ring-2 focus-within:ring-indigo-400';
        control.style.cssText='min-height:44px;height:100%;min-width:44px';
        const icon=document.createElement('span');
        icon.setAttribute('aria-hidden','true');
        icon.className='text-dim pointer-events-none';
        icon.style.cssText='width:10px;height:10px;border:solid currentColor;border-width:0 2px 2px 0;transform:translateY(-2px) rotate(45deg)';
        const select=document.createElement('select');
        select.setAttribute('aria-label',prefix+'저장한 '+label+' 선택');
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
                option.textContent=name || (values.length ? '저장한 '+label+' 고르기' : '설정에서 '+label+' 이름을 추가해 주세요');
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
    const mountClientPicker=(input,container,prefix)=>mountNamePicker(input,container,nameLists.client,prefix);
    const mountCompanyPicker=(input,container,prefix)=>mountNamePicker(input,container,nameLists.company,prefix);
    const mountClientListSettings=container=>mountNameListSettings(container,nameLists.client);
    const mountCompanyListSettings=container=>mountNameListSettings(container,nameLists.company);
    const routeEnglishAliases=[
        [/옥포\s*엘크루\s*랜드마크/g, 'Okpo Elcru Landmark'],
        [/거제\s*(?:호텔\s*)?스테이\s*온/g, 'Hotel Stay On, Geoje'], [/호텔\s*스테이\s*온/g, 'Hotel Stay On'],
        [/부산역/g,'Busan Station'], [/토요코인(?:\s*호텔)?/g,'Toyoko Inn'],
        [/김해\s*(?:국제\s*)?공항/g,'Gimhae International Airport'],
        [/인천\s*(?:국제\s*)?공항/g,'Incheon International Airport'],
        [/김포\s*(?:국제\s*)?공항/g,'Gimpo International Airport'],
        [/미진\s*타워\s*팰리스/g,'Mijin Tower Palace'], [/유로\s*스카이/g,'Euro Sky'],
        [/S\s*빌리지|에스\s*빌리지/gi,'S Village'], [/삼성호텔/g,'Samsung Hotel'],
        [/부산항/g,'Busan Port'], [/부산광역시|부산시|부산(?=\s|$)/g,'Busan'],
        [/거제시/g,'Geoje-si'], [/거제/g,'Geoje'], [/김해시/g,'Gimhae-si'], [/김해/g,'Gimhae'],
        [/서울특별시|서울시|서울/g,'Seoul'], [/경상남도/g,'Gyeongsangnam-do'],
        [/센텀중앙로/g,'Centum Jungang-ro'], [/울산광역시|울산시|울산(?=\s|$)/g,'Ulsan'], [/경상북도/g,'Gyeongsangbuk-do']
    ];
    function romanizePlaceWord(word) {
        const onset=['g','kk','n','d','tt','r','m','b','pp','s','ss','','j','jj','ch','k','t','p','h'];
        const vowel=['a','ae','ya','yae','eo','e','yeo','ye','o','wa','wae','oe','yo','u','wo','we','wi','yu','eu','ui','i'];
        const final=['','k','k','k','n','n','n','t','l','k','m','l','l','l','p','l','m','p','p','t','t','ng','t','t','k','t','p','t'];
        const syllables=[...word].map(char=>{
            const code=char.charCodeAt(0)-0xAC00;
            return {a:Math.floor(code/588),v:Math.floor(code%588/28),z:code%28};
        });
        return syllables.map(({a,v,z},i)=>{
            const prev=syllables[i-1];
            let start=onset[a],end=final[z];
            if (a===5 && prev?.z===8) start='l';
            if ([2,6].includes(syllables[i+1]?.a)) end=({k:'ng',t:'n',p:'m'})[end] || end;
            return start+vowel[v]+end;
        }).join('');
    }
    function englishRoutePlace(raw) {
        let text=String(raw || '').trim();
        if(!text) return '';
        text=text.replace(/^#\s*(\d+)\s*[-–]\s*(\d+)\s*,?\s+(.+)$/u, '$3, Building $1, Unit $2')
            .replace(/\bBlock\s+(\d+)\s*[-–]\s*(\d+)\b/gi,'Building $1, Unit $2');
        if (!/[가-힣]/.test(text)) return text;
        text=text.replace(/(^|[ \t]+)(\d+)\s*동\s*(\d+)\s*호(?=\s|$|[,.)])/g,(_,lead,building,unit)=>(lead?', ':'')+'Building '+building+', Unit '+unit)
            .replace(/^국내(?:선)?(?=\s|$)/,'Domestic Terminal')
            .replace(/^국제(?:선)?(?=\s|$)/,'International Terminal')
            .replace(/(?:국내선|국내\s*터미널)/g,' Domestic Terminal')
            .replace(/(?:국제선|국제\s*터미널)/g,' International Terminal');
        for(const [pattern,place] of routeEnglishAliases) {
            text=text.replace(pattern,(match,index,source)=>{
                const spacedBefore=index>0&&/[가-힣A-Za-z]/.test(source[index-1])?' ':'';
                const spacedAfter=/[가-힣A-Za-z]/.test(source[index+match.length]||'')?' ':'';
                return spacedBefore+place+spacedAfter;
            });
        }
        text=text.replace(/\s+앞(?=\s|[,.]|$)/g,' (entrance)')
            .replace(/([가-힣]+)번길(?=\s|[\d,.]|$)/g,(_,name)=>romanizePlaceWord(name)+'beon-gil')
            .replace(/([가-힣]+)(대로|로|길|읍|면|리|구|동)(?=\s|[\d,.]|$)/g,(_,name,suffix)=>
                romanizePlaceWord(name)+({대로:'-daero',로:'-ro',길:'-gil',읍:'-eup',면:'-myeon',리:'-ri',구:'-gu',동:'-dong'})[suffix])
            .replace(/([가-힣]+)(공항|호텔|아파트|역)(?=\s|[,.]|$)/g,(_,name,suffix)=>
                romanizePlaceWord(name)+' '+({공항:'Airport',호텔:'Hotel',아파트:'Apartments',역:'Station'})[suffix])
            .replace(/[가-힣]+/g,word=>romanizePlaceWord(word))
            .replace(/(^|[\s,(])([a-z])/g,(_,before,letter)=>before+letter.toUpperCase())
            .replace(/\s+,/g,',').replace(/[ \t]{2,}/g,' ').trim();
        return text;
    }
    function mountChecklist(card, rowNumber) {
        const section=document.createElement('div');
        section.className='space-y-2 mb-3';
        const list=document.createElement('div');
        list.className='space-y-2';
        const add=document.createElement('button');
        add.type='button';
        add.className='card-payment-status';
        add.textContent='＋ 확인 항목 추가 Add Checklist Item';
        add.setAttribute('aria-label',`${rowNumber}번째 일정 확인 항목 추가`);
        const items=[];
        function labelRows() {
            items.forEach(({done,input,remove},index)=>{
                const label=`${rowNumber}번째 일정 확인 항목 ${index+1}`;
                done.setAttribute('aria-label',label+' 완료');
                input.setAttribute('aria-label',label+' 문구');
                remove.setAttribute('aria-label',label+' 삭제');
            });
        }
        add.onclick=()=>{
            const row=document.createElement('div');
            row.className='flex items-center gap-2';
            const done=document.createElement('input');
            done.type='checkbox';done.className='w-5 h-5 shrink-0';
            const input=document.createElement('input');
            input.type='text';input.maxLength=80;input.placeholder='예: 카시트 확인';
            input.className='input-field flex-1 min-w-0';
            input.onkeydown=event=>{
                if(event.key==='Enter' && !event.isComposing){event.preventDefault();input.blur();}
            };
            const remove=document.createElement('button');
            remove.type='button';remove.textContent='삭제';remove.className='shrink-0 p-2 text-sm text-dim';
            const item={done,input,remove};
            remove.onclick=()=>{items.splice(items.indexOf(item),1);row.remove();labelRows();add.focus();};
            items.push(item);
            row.append(done,input,remove);
            list.appendChild(row);
            labelRows();input.focus();
        };
        section.append(list,add);
        card.appendChild(section);
        return ()=>items.map(({done,input})=>({label:input.value.trim().slice(0,80),done:done.checked===true}))
            .filter(item=>item.label);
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
            let readChecks;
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
                } else if (name==='supplier' || name==='pickupCompany') {
                    const pickerRow=document.createElement('div');
                    pickerRow.className='flex items-end gap-1 mb-2';
                    wrap.className='block text-sm flex-1 min-w-0';
                    wrap.appendChild(input);pickerRow.appendChild(wrap);
                    (name==='supplier' ? mountClientPicker : mountCompanyPicker)(input,pickerRow,`${index+1}번째 일정 `);
                    card.appendChild(pickerRow);inputs[name]=input;
                    return;
                } else {
                    wrap.appendChild(input);
                }
                if (name==='departure' || name==='arrival') {
                    const hint=document.createElement('span');hint.className='block text-xs text-dim';
                    hint.setAttribute('lang','en');
                    const updateHint=()=>{
                        const english=englishRoutePlace(input.value);
                        hint.textContent=english && english!==input.value.trim() ? english : '';
                    };
                    updateHint();input.addEventListener('input',updateHint);wrap.appendChild(hint);
                }
                card.appendChild(wrap);inputs[name]=input;
                if(name==='amount') readChecks=mountChecklist(card,index+1);
            });
            list.appendChild(card);return {selected,inputs,rowNumber:index+1,readChecks};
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
                const selected=chosen.map(editor=>({
                    ...Object.fromEntries(fields.map(([name])=>[name,editor.inputs[name].value.trim()])),
                    extraChecks:editor.readChecks()
                }));
                validate(selected, chosen.map(editor=>editor.rowNumber));submit.disabled=true;
                save(selected);overlay.remove();
            } catch(err) {error.textContent=err.message;submit.disabled=false;}
        };
        document.body.appendChild(overlay);close.focus();
    }
    const api={splitContact,detectTable,rowBooking,readRows,looksLikeDispatchTable,englishRoutePlace,readAmount,validate,key,freshRows,review,mountClientPicker,mountCompanyPicker,mountClientListSettings,mountCompanyListSettings};
    if(typeof module!=='undefined' && module.exports)module.exports=api;
    else root.LogritBookingImage=api;
})(typeof window!=='undefined'?window:globalThis);
