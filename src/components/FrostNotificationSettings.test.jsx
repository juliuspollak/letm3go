import {act,cleanup,fireEvent,render,screen} from '@testing-library/react';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
const api=vi.hoisted(()=>({loadFrostNotificationSetting:vi.fn(),saveFrostNotificationSetting:vi.fn()}));
vi.mock('../lib/frostSiegeApi.js',()=>({loadFrostNotificationSetting:(...args)=>api.loadFrostNotificationSetting(...args),
 saveFrostNotificationSetting:(...args)=>api.saveFrostNotificationSetting(...args)}));
import FrostNotificationSettings from './FrostNotificationSettings.jsx';
afterEach(cleanup);
beforeEach(()=>{
 api.loadFrostNotificationSetting.mockReset().mockResolvedValue(true);
 api.saveFrostNotificationSetting.mockReset().mockResolvedValue(undefined);
});
const flush=()=>act(async()=>{await Promise.resolve();await Promise.resolve();});

it('loads the switch on, locks it while saving and stores the change',async()=>{
 let finish;
 api.saveFrostNotificationSetting.mockImplementation(()=>new Promise(resolve=>{finish=resolve;}));
 render(<FrostNotificationSettings owner="me"/>);await flush();
 const box=screen.getByRole('checkbox',{name:'When someone knocks out my bubble in Frost Siege'});
 expect(box).toBeChecked();
 fireEvent.click(box);
 expect(box).not.toBeChecked();
 expect(box).toBeDisabled();
 expect(api.saveFrostNotificationSetting).toHaveBeenCalledWith(false,undefined,'me');
 await act(async()=>finish());
 expect(box).toBeEnabled();
});

it('restores the switch and explains when saving fails',async()=>{
 api.saveFrostNotificationSetting.mockRejectedValueOnce(new Error('Frost Siege notification settings were not saved.'));
 render(<FrostNotificationSettings owner="me"/>);await flush();
 const box=screen.getByRole('checkbox',{name:'When someone knocks out my bubble in Frost Siege'});
 fireEvent.click(box);await flush();
 expect(screen.getByRole('alert')).toHaveTextContent('Frost Siege notification settings were not saved.');
 expect(box).toBeChecked();
});

it('explains when the switch cannot be loaded offline',async()=>{
 api.loadFrostNotificationSetting.mockRejectedValueOnce(new Error('offline'));
 render(<FrostNotificationSettings owner="me"/>);await flush();
 expect(screen.getByText('Frost Siege notification settings are unavailable offline.')).toBeInTheDocument();
 expect(screen.queryByRole('checkbox')).toBeNull();
});
