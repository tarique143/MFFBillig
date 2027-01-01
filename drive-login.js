const googleConfig = {clientId:'918990731533-koilt2arngcevamq8dkdj5t12van7eo9.apps.googleusercontent.com'};
const fileKey='mff-drive-ledger-v1';
const libs=new Map();
function loadLibrary(src) {
    if (!libs.has(src)) libs.set(src,new Promise((resolve,reject)=>{
        const script=document.createElement('script');
        script.src=src;
        script.onload=resolve;
        script.onerror=()=>{libs.delete(src);reject(Error('Google sign-in unavailable. Check your connection.'));};
        document.head.append(script);
    }));
    return libs.get(src);
}
async function selectLedger(token) {
    // drive.file lists only documents already granted to this app.
    const params=new URLSearchParams({
        q:"trashed=false and name='MFF Bill History' and mimeType='application/vnd.google-apps.spreadsheet'",
        fields:'files(id),nextPageToken',pageSize:'2'
    });
    const lookup=await fetch('https://www.googleapis.com/drive/v3/files?'+params,{
        headers:{Authorization:'Bearer '+token},cache:'no-store',redirect:'error'
    });
    if (!lookup.ok) throw Error('Drive lookup failed ('+lookup.status+'). Check your connection and reconnect.');
    const found=await lookup.json();
    if (!found.files?.length) return chooseBillingFile(token);
    if (found.nextPageToken || found.files.length!==1)
        throw Error('Multiple billing sheets found. Check the original MFF Bill History file in Drive.');
    return found.files[0].id;
}
async function chooseBillingFile(token) {
    await loadLibrary('https://apis.google.com/js/api.js');
    await new Promise((resolve,reject)=>gapi.load('picker',{
        callback:resolve,onerror:()=>reject(Error('Could not load Google file selection.'))
    }));
    return new Promise((resolve,reject)=>{
        const view=new google.picker.DocsView(google.picker.ViewId.SPREADSHEETS)
            .setQuery('MFF Bill History').setSelectFolderEnabled(false);
        const picker=new google.picker.PickerBuilder()
            .setTitle('Choose the original MFF Bill History spreadsheet')
            .setAppId(googleConfig.clientId.split('-')[0])
            .setOAuthToken(token).addView(view).setOrigin(location.origin)
            .setCallback(data=>{
                if(data.action===google.picker.Action.CANCEL)reject(Error('No file selected.'));
                if(data.action===google.picker.Action.PICKED)resolve(data.docs[0].id);
            }).build();
        picker.setVisible(true);
    });
}
let driveLedger=null;
function configureGoogle() {
    if(location.origin!=='https://tarique143.github.io' || !googleConfig.clientId || cloud)return;
    const connect=byId('connectGoogle');
    connect.hidden=false;
    if(localStorage.getItem(fileKey)){
        connect.textContent='Reconnect Google';
        byId('driveNotice').hidden=false;
    }
    byId('driveAccess').hidden=true;
    connect.onclick=async()=>{
        if(busy)return;
        if(!window.google?.accounts?.oauth2){
            try{await loadLibrary('https://accounts.google.com/gsi/client');}
            catch(e){statusMessage(e.message);return;}
        }
        connect.disabled=true;statusMessage('Connecting to Google…');
        const fail=err=>{connect.disabled=false;statusMessage(err.message||'Google sign-in cancelled.');};
        try{
            google.accounts.oauth2.initTokenClient({
                client_id:googleConfig.clientId,
                scope:'https://www.googleapis.com/auth/drive.file',
                include_granted_scopes:false,
                error_callback:fail,
                callback:async response=>{
                    try{
                        if(response.error||!response.access_token)throw Error('Google access was not granted.');
                        const expires=Date.now()+Number(response.expires_in)*1000-30000;
                        let id=driveLedger ? localStorage.getItem(fileKey) : null;
                        if(!id)id=await selectLedger(response.access_token);
                        if(driveLedger && billStorageKey!=='mff-drive-draft-'+id)throw Error('Please reload before changing accounts.');
                        const ledger=createDriveLedger(response.access_token,id,expires);
                        let list;
                        try {list=await ledger('list');}
                        catch(error) {
                            if(!driveLedger && localStorage.getItem(fileKey)===id) localStorage.removeItem(fileKey);
                            throw error;
                        }
                        if(busy)throw Error("Finish the current operation and reconnect.");
                        if(!driveLedger){
                            if((billItems.length||byId('customer-name').value||byId('product-name').value)&&
                                !confirm('Open Google Drive bills? Local bills stay on this browser. Finish adding any unsubmitted items first.'))return;
                            saveBillState();
                            localStorage.setItem(fileKey,id);
                            billStorageKey='mff-drive-draft-'+id;
                            driveLedger=ledger;window.mffDrive=ledger;
                            records=list;
                            mode='Google Drive';
                            if(localStorage.getItem(billStorageKey)) {
                                const draft=JSON.parse(localStorage.getItem(billStorageKey));
                                displayInvoice(draft);
                            } else clearInvoice();
                            navigateTo('Dashboard');
                            byId('exportLocal').hidden=true;
                            byId('disconnectGoogle').hidden=false;
                            byId('storageInfo').textContent='Saving to Google Drive. Refresh to see edits from other devices.';
                        }
                        driveLedger=ledger;window.mffDrive=ledger;
                        records=list;
                        connect.textContent='Reconnect Google';
                        byId('driveNotice').hidden=true;
                        showRecords();
                        statusMessage(records.length+' saved bills');
                    }catch(e){fail(e);}
                    finally{connect.disabled=false;}
                }
            }).requestAccessToken();
        }catch(e){fail(e);}
    };
    byId('disconnectGoogle').onclick=()=>{
        if(!busy&&confirm('Return to local bills? Save any current changes first.')){
            localStorage.removeItem(fileKey);
            saveBillState();
            location.reload();
        }
    };
    loadLibrary('https://accounts.google.com/gsi/client').catch(()=>{});
}
