import {useEffect,useState} from 'react';
import {loadFrostNotificationSetting,saveFrostNotificationSetting} from '../lib/frostSiegeApi.js';

// The Frost Siege knockout alert, in Account & settings beside the segment
// switches. The server reads this switch before it writes a knockout into the
// inbox, so turning it off stops both the in-app list and the push. Pokes,
// feedback and segment notifications are unaffected.
export default function FrostNotificationSettings({owner}){
 const [enabled,setEnabled]=useState(null),[error,setError]=useState(''),[saving,setSaving]=useState(false);
 useEffect(()=>{
  let alive=true;
  loadFrostNotificationSetting(undefined,owner).then(value=>{if(alive)setEnabled(value);})
   .catch(()=>{if(alive)setError('Frost Siege notification settings are unavailable offline.');});
  return()=>{alive=false;};
 },[owner]);
 if(enabled===null)return error?<p className="muted small-copy">{error}</p>:null;
 const change=async next=>{
  if(saving)return;
  setSaving(true);setError('');setEnabled(next);
  try{await saveFrostNotificationSetting(next,undefined,owner);}
  catch(failure){setEnabled(!next);setError(failure.message||'Frost Siege notification settings were not saved.');}
  finally{setSaving(false);}
 };
 return <fieldset className="segment-notification-settings" disabled={saving}>
  <legend>Frost Siege</legend>
  <label><input type="checkbox" checked={enabled} onChange={event=>void change(event.target.checked)}/><span>When someone knocks out my bubble in Frost Siege</span></label>
  {error&&<p role="alert" className="error">{error}</p>}
 </fieldset>;
}
