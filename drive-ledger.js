// Only Google Picker-selected spreadsheets are accessible. Never store bearer tokens.
function createDriveLedger(accessToken, fileId, expiresAt) {
    if (!/^[a-zA-Z0-9_-]+$/.test(fileId)) throw Error('Invalid spreadsheet ID.');
    const base = 'https://sheets.googleapis.com/v4/spreadsheets/' + fileId;
    const conflict = 'Bill changed on another device. Refresh and reopen it.';
    async function api(path, body) {
        if (Date.now() >= expiresAt) throw Error('Google session expired. Reconnect to continue.');
        const response = await fetch(base + path, {
            method: body ? 'POST' : 'GET',
            headers: {Authorization: 'Bearer ' + accessToken, 'Content-Type':'application/json'},
            body: body ? JSON.stringify(body) : undefined,
            cache:'no-store', redirect:'error'
        });
        if (!response.ok) {
            if (response.status === 401) throw Error('Reconnect your Google account.');
            if (response.status === 403 || response.status === 404) throw Error('Check Google account and file permissions.');
            throw Error('Google Sheets request failed. Refresh before trying again.');
        }
        return response.json();
    }

    async function readLedger() {
        const meta = await api('?fields=properties(title),sheets(properties(sheetId,title,index))');
        const tab = meta.sheets.find(sheet=>sheet.properties.index===0)?.properties;
        if (!tab || meta.properties.title !== 'MFF Bill History') throw Error('Choose the original MFF Bill History spreadsheet.');
        const range = encodeURIComponent("'" + tab.title.replaceAll("'","''") + "'!A:A");
        const data = await api('/values/' + range + '?valueRenderOption=FORMULA');
        const entries = [];
        const ids = new Set();
        for (const [index,row] of (data.values||[]).entries()) {
            if (!row[0]) continue;
            let bill;
            try { bill = JSON.parse(row[0]); } catch { throw Error('Unexpected data in billing sheet. Nothing changed.'); }
            if (!bill?.id || ids.has(bill.id) || !Number.isInteger(bill.version) ||
                typeof bill.fields?.billNo !== 'string' || !Array.isArray(bill.billItems) ||
                !Number.isFinite(bill.total)) throw Error('Unexpected invoice format. Check the selected sheet.');
            ids.add(bill.id);
            entries.push({index,raw:row[0],bill});
        }
        return {entries,sheetId:tab.sheetId};
    }

    return async function request(action, record) {
        const {entries,sheetId} = await readLedger();
        const rows = entries.map(entry=>entry.bill);
        if (action === 'list') return rows;
        const match = entries.find(entry=>entry.bill.id===record.id);
        if ((match?.bill.version ?? 0)!==record.version) throw Error(conflict);
        if (action==='delete') {
            if (!match) throw Error(conflict);
            // The existing Apps Script owns physical row deletion and its lock.
            throw Error('Delete from the private Drive app in Settings to avoid removing another bill during simultaneous edits.');
        }
        if (action!=='save') throw Error('Unknown invoice action.');
        const number = record.fields.billNo.trim().toLowerCase();
        if (!number || rows.some(r=>r.id!==record.id && r.fields.billNo.trim().toLowerCase()===number))
            throw Error('Bill number already exists. Open it from history.');
        const updated = {...record,version:record.version+1,updated:Date.now()};
        const data = JSON.stringify(updated);
        if (data.length>49000) throw Error('Bill too large to save.');
        // Replace only the exact previously read JSON. A shifted or edited row cannot be overwritten.
        const change = match ? {findReplace:{
            range:{sheetId,startRowIndex:match.index,endRowIndex:match.index+1,startColumnIndex:0,endColumnIndex:1},
            find:match.raw,replacement:data,matchCase:true,matchEntireCell:true,searchByRegex:false
        }} : {appendCells:{sheetId,rows:[{values:[{userEnteredValue:{stringValue:data}}]}],fields:'userEnteredValue'}};
        const result = await api(':batchUpdate',{requests:[change]});
        if (match && result.replies?.[0]?.findReplace?.occurrencesChanged!==1) throw Error(conflict);
        return [...rows.filter(r=>r.id!==record.id),updated];
    };
}
