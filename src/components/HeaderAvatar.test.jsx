import {cleanup,fireEvent,render,screen} from '@testing-library/react';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import HeaderAvatar from './HeaderAvatar.jsx';
import NotificationList from './NotificationList.jsx';
import {loadRecent} from '../lib/notifications.js';
vi.mock('../lib/notifications.js',async importOriginal=>({...await importOriginal(),loadRecent:vi.fn()}));
vi.mock('../lib/supabase.js',()=>({supabase:null}));

let animate,reduce=false;
beforeEach(()=>{
 animate=vi.fn();reduce=false;
 HTMLElement.prototype.animate=animate;
 window.matchMedia=vi.fn(query=>({matches:reduce&&query.includes('reduce'),media:query}));
});
afterEach(()=>{cleanup();delete HTMLElement.prototype.animate;});

it('shows the unread count at the lower right of the avatar, as 9+ above nine',()=>{
 const {rerender}=render(<HeaderAvatar count={3} onOpen={()=>{}}><span>A</span></HeaderAvatar>);
 expect(screen.getByRole('button',{name:'Open profile, 3 new notifications'})).toHaveTextContent('3');
 rerender(<HeaderAvatar count={12} onOpen={()=>{}}><span>A</span></HeaderAvatar>);
 expect(screen.getByRole('button',{name:'Open profile, 12 new notifications'}).querySelector('.notification-badge')).toHaveTextContent('9+');
 rerender(<HeaderAvatar count={0} onOpen={()=>{}}><span>A</span></HeaderAvatar>);
 expect(screen.getByRole('button',{name:'Open profile'}).querySelector('.notification-badge')).toBeNull();
});

it('wiggles once when new notifications arrive, never when they are read, and opens Profile',()=>{
 const onOpen=vi.fn();
 const {rerender}=render(<HeaderAvatar count={0} onOpen={onOpen}><span>A</span></HeaderAvatar>);
 expect(animate).not.toHaveBeenCalled();
 rerender(<HeaderAvatar count={2} onOpen={onOpen}><span>A</span></HeaderAvatar>);
 expect(animate).toHaveBeenCalledTimes(1);
 expect(animate.mock.calls[0][1]).toMatchObject({iterations:1});
 rerender(<HeaderAvatar count={2} onOpen={onOpen}><span>A</span></HeaderAvatar>);
 rerender(<HeaderAvatar count={1} onOpen={onOpen}><span>A</span></HeaderAvatar>);
 expect(animate).toHaveBeenCalledTimes(1);
 fireEvent.click(screen.getByRole('button'));expect(onOpen).toHaveBeenCalled();
});

it('does not wiggle with Reduce Motion on',()=>{
 reduce=true;
 const {rerender}=render(<HeaderAvatar count={0} onOpen={()=>{}}><span>A</span></HeaderAvatar>);
 rerender(<HeaderAvatar count={4} onOpen={()=>{}}><span>A</span></HeaderAvatar>);
 expect(animate).not.toHaveBeenCalled();
});

it('opens a notification where it belongs and marks only that one read',()=>{
 const onOpen=vi.fn(),onRead=vi.fn();
 const id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
 const items=[{id:7,kind:'segment_pb',title:'New personal best',body:'Grove climb: 00:01:35',route:{screen:'segment',id},created_at:'2026-11-10T01:00:00Z'},
  {id:8,kind:'feedback_reply',title:'Reply to your feedback',body:'Fixed',route:{screen:'feedback',id},created_at:'2026-11-10T00:00:00Z'}];
 render(<NotificationList items={items} onOpen={onOpen} onRead={onRead}/>);
 fireEvent.click(screen.getByRole('button',{name:/New personal best/}));
 expect(onRead).toHaveBeenCalledWith(7);expect(onOpen).toHaveBeenCalledWith({screen:'segment',id});
 fireEvent.click(screen.getByRole('button',{name:/Reply to your feedback/}));
 expect(onOpen).toHaveBeenLastCalledWith({screen:'feedback',id});
});

it('clears visible notifications together without opening a destination',()=>{
 const onReadAll=vi.fn(),onOpen=vi.fn();
 render(<NotificationList items={[{id:7,title:'Ride'},{id:8,title:'Reply'}]} onOpen={onOpen} onReadAll={onReadAll}/>);
 fireEvent.click(screen.getByRole('button',{name:'Mark all as read'}));
 expect(onReadAll).toHaveBeenCalledWith([7,8]);
 expect(onOpen).not.toHaveBeenCalled();
});

it('says when there is nothing new',()=>{
 render(<NotificationList items={[]} onOpen={()=>{}} onRead={()=>{}}/>);
 expect(screen.getByText('No new notifications.')).toBeInTheDocument();
});

it('shows and hides earlier notifications while keeping new notifications visible',async()=>{
 const unread={id:1,title:'New message',created_at:'2026-11-10T00:00:00Z'};
 loadRecent.mockResolvedValue([unread,{id:2,title:'Older message',created_at:'2026-11-09T00:00:00Z'}]);
 render(<NotificationList items={[unread]} onOpen={()=>{}} onRead={()=>{}}/>);
 fireEvent.click(screen.getByRole('button',{name:'Show earlier'}));
 expect(await screen.findByRole('button',{name:/Older message/})).toBeInTheDocument();
 expect(screen.getAllByRole('button',{name:/New message/})).toHaveLength(1);
 fireEvent.click(screen.getByRole('button',{name:'Hide earlier',expanded:true}));
 expect(screen.queryByRole('button',{name:/Older message/})).toBeNull();
 expect(screen.getByRole('button',{name:/New message/})).toBeInTheDocument();
 expect(screen.getByRole('button',{name:'Show earlier',expanded:false})).toBeInTheDocument();
});

it('explains when there are no earlier notifications',async()=>{
 loadRecent.mockResolvedValue([]);
 render(<NotificationList items={[]} onOpen={()=>{}} onRead={()=>{}}/>);
 fireEvent.click(screen.getByRole('button',{name:'Show earlier'}));
 expect(await screen.findByRole('button',{name:'Hide earlier'})).toBeInTheDocument();
 expect(screen.getByText('No earlier notifications.')).toBeVisible();
});
