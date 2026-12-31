function doGet() {
  return HtmlService.createHtmlOutputFromFile('index')
    .setTitle('MFF Billing').addMetaTag('viewport','width=device-width, initial-scale=1');
}

// Deploy for the signed-in user, access Only myself.
function invoices(action, record) {
  const lock = LockService.getUserLock();
  lock.waitLock(15000);
  try {
    const props = PropertiesService.getUserProperties();
    const key = props.getProperty('ledger');
    const book = key ? SpreadsheetApp.openById(key) : SpreadsheetApp.create('MFF Bill History');
    if (!key) props.setProperty('ledger', book.getId());
    const sheet = book.getSheets()[0];
    const rows = sheet.getLastRow() ? sheet.getRange(1,1,sheet.getLastRow(),1).getValues().map(row=>JSON.parse(row[0])) : [];
    if (action === 'list') return rows;
    const i = rows.findIndex(r=>r.id===record.id);
    if ((i<0 ? 0 : rows[i].version)!==record.version || (i<0 && action==='delete'))
      throw Error('Bill changed on another device. Refresh History and reopen it.');
    if (action==='delete') {
      sheet.deleteRow(i+1);
      rows.splice(i,1);
    } else if (action==='save') {
      const number = record.fields.billNo.trim().toLowerCase();
      if (!number || rows.some(r=>r.id!==record.id && r.fields.billNo.trim().toLowerCase()===number))
        throw Error('Use a unique bill number or open the existing bill.');
      record.version++;
      record.updated=Date.now();
      const data=JSON.stringify(record);
      if (data.length>49000) throw Error('Bill too large to save.');
      const target=i<0 ? rows.length : i;
      sheet.getRange(target+1,1).setValue(data);
      rows[target]=record;
    } else throw Error('Invalid action');
    SpreadsheetApp.flush();
    return rows;
  } finally { lock.releaseLock(); }
}
