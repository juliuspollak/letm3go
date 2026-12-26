import { beforeEach, expect, it, vi } from 'vitest';
const m = vi.hoisted(() => ({ platform: 'ios', getState: vi.fn(), currentPosition: vi.fn(), addListener: vi.fn() }));
vi.mock('@capacitor/core', () => ({
  Capacitor: { getPlatform: () => m.platform, isNativePlatform: () => m.platform === 'ios' },
  registerPlugin: () => m,
}));
import { emptyRecorder, onOpenRecording, recorder, recorderAvailable } from './recorder.js';

beforeEach(() => { m.platform = 'ios'; });

// `getState` is the single read every screen depends on: History, the recorder
// panel, the watch inbox import and private sharing all start here. These tests
// pin the bridge contract itself (a snapshot is forwarded untouched, a native
// failure is never turned into an empty list, and the web build never pretends
// native storage exists) so a change in plugin wiring fails here, not on a ride.

it('forwards the native snapshot untouched', async () => {
  const snapshot = {
    ownerID: 'OWNER-1', trips: [{ id: 'ride', state: 'finished' }], places: [],
    permission: 'always', storageReady: true, version: '2.4', build: '412',
    watchInbox: { pending: 1 }, deletedIDs: [],
  };
  m.getState.mockResolvedValue(snapshot);
  expect(recorderAvailable()).toBe(true);
  expect(await recorder.getState()).toBe(snapshot);
  expect(m.getState).toHaveBeenCalledTimes(1);
  expect(m.getState).toHaveBeenCalledWith();
});

it('surfaces a failed native read instead of inventing an empty recorder', async () => {
  m.getState.mockRejectedValue(new Error('ManualRecorder bridge unavailable'));
  await expect(recorder.getState()).rejects.toThrow('ManualRecorder bridge unavailable');
});

it('reports an unavailable, unready recorder on the web build', async () => {
  m.platform = 'web';
  expect(recorderAvailable()).toBe(false);
  const state = await recorder.getState();
  expect(state).toBe(emptyRecorder);
  expect(state).toMatchObject({ trips: [], active: null, permission: 'unavailable', storageReady: false, build: 'web' });
  expect(m.getState).not.toHaveBeenCalled();
});

it('subscribes native notification taps to opening the active workout', async () => {
  const handle = { remove: vi.fn() };
  m.addListener.mockResolvedValue(handle);
  const listener = vi.fn();
  expect(await onOpenRecording(listener)).toBe(handle);
  expect(m.addListener).toHaveBeenCalledWith('openRecording', listener);
});

it('forwards publisher intent and its freshness bound to native fix selection', async () => {
  const fix={latitude:-33.8,longitude:151.2,accuracy:12,timestamp:123};
  m.currentPosition.mockResolvedValue(fix);
  expect(await recorder.currentPosition({publisher:'household',allowStationary:true,maxAge:3})).toBe(fix);
  expect(m.currentPosition).toHaveBeenLastCalledWith({publisher:'household',allowStationary:true,maxAge:3});
});
