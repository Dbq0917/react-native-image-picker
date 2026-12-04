/**
 * @jest-environment jsdom
 */

import {describe, it, expect, beforeEach, afterEach} from '@jest/globals';

import {camera} from './web';
import {
  activeCameraSessions,
  getActiveCameraSessions,
} from './webCameraSession';

function createFakeStream(): {stream: MediaStream; stopTrack: jest.Mock} {
  const stopTrack = jest.fn();
  const track = {
    kind: 'video',
    label: 'fake-camera-track',
    readyState: 'live',
    enabled: true,
    stop: stopTrack,
  } as unknown as MediaStreamTrack;

  const stream = {
    id: 'fake-media-stream',
    active: true,
    getTracks: jest.fn(() => [track]),
    getVideoTracks: jest.fn(() => [track]),
    getAudioTracks: jest.fn(() => []),
    addTrack: jest.fn(),
    removeTrack: jest.fn(),
    clone: jest.fn(),
  } as unknown as MediaStream;

  return {stream, stopTrack};
}

function createDeferred<T>(): {
  promise: Promise<T>;
  resolve: (value: T | PromiseLike<T>) => void;
  reject: (reason?: unknown) => void;
} {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return {promise, resolve, reject};
}

const flushMacrotasks = () => new Promise((resolve) => setTimeout(resolve, 0));

function findButtonByIcon(iconClass: string): HTMLButtonElement {
  const icon = document.querySelector(`i.${iconClass}`);
  const button = icon?.closest('button');
  if (!button) {
    throw new Error(`camera button with icon "${iconClass}" was not rendered`);
  }
  return button as HTMLButtonElement;
}

describe('撤回与取流', () => {
  let getUserMediaMock: jest.Mock;
  let getContextSpy: jest.SpyInstance;
  let toDataURLSpy: jest.SpyInstance;
  let playSpy: jest.SpyInstance;

  beforeEach(() => {
    document.body.innerHTML = '';
    document.getElementById('injected-font-awesome')?.remove();
    activeCameraSessions.clear();

    getUserMediaMock = jest.fn();
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {getUserMedia: getUserMediaMock},
    });

    getContextSpy = jest
      .spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockReturnValue({
        drawImage: jest.fn(),
        clearRect: jest.fn(),
      } as unknown as CanvasRenderingContext2D);
    toDataURLSpy = jest
      .spyOn(HTMLCanvasElement.prototype, 'toDataURL')
      .mockReturnValue('data:image/png;base64,QUJDREVGR0hJSktMTU5PUA==');
    playSpy = jest
      .spyOn(HTMLVideoElement.prototype, 'play')
      .mockResolvedValue(undefined);
  });

  afterEach(() => {
    jest.restoreAllMocks();
    activeCameraSessions.clear();
    document.body.innerHTML = '';
  });

  it('先撤回后到流：晚到的流当场停止，遮罩拆除且撤回后不再回调结果', async () => {
    const pendingStream = createDeferred<MediaStream>();
    const {stream: lateStream, stopTrack} = createFakeStream();
    getUserMediaMock.mockReturnValue(pendingStream.promise);

    const callback = jest.fn();
    const pickerPromise = camera({mediaType: 'photo'}, callback);

    expect(getUserMediaMock).toHaveBeenCalledTimes(1);
    expect(getUserMediaMock).toHaveBeenCalledWith({
      audio: false,
      video: true,
    });
    expect(findButtonByIcon('fa-close')).toBeTruthy();
    expect(getActiveCameraSessions()).toHaveLength(1);

    // User withdraws (cancel/close) while the stream request is still pending.
    findButtonByIcon('fa-close').click();

    await expect(pickerPromise).resolves.toMatchObject({
      assets: [],
      didCancel: true,
    });
    expect(callback).toHaveBeenCalledTimes(1);
    expect(callback).toHaveBeenLastCalledWith(
      expect.objectContaining({didCancel: true, assets: []}),
    );

    // Mask is removed and the session is deregistered at withdrawal time.
    expect(document.body.querySelector('button')).toBeNull();
    expect(getActiveCameraSessions()).toHaveLength(0);

    // The stream finally resolves after withdrawal: it must be stopped on the
    // spot and must not produce any additional callback/result.
    pendingStream.resolve(lateStream);
    await flushMacrotasks();

    expect(stopTrack).toHaveBeenCalledTimes(1);
    expect(callback).toHaveBeenCalledTimes(1);
    expect(getActiveCameraSessions()).toHaveLength(0);
    expect(document.body.querySelector('button')).toBeNull();
    expect(getContextSpy).not.toHaveBeenCalled();
    expect(toDataURLSpy).not.toHaveBeenCalled();
    expect(playSpy).not.toHaveBeenCalled();
  });

  it('正常取帧：捕获一帧并保存后走同一套收尾，流被释放且回调资产', async () => {
    const {stream, stopTrack} = createFakeStream();
    getUserMediaMock.mockResolvedValue(stream);

    const callback = jest.fn();
    const pickerPromise = camera({mediaType: 'photo'}, callback);

    await flushMacrotasks();
    expect(playSpy).toHaveBeenCalledTimes(1);
    expect(getActiveCameraSessions()).toHaveLength(1);

    // Capture the frame as the credential, then confirm/apply it.
    findButtonByIcon('fa-camera').click();
    expect(findButtonByIcon('fa-check')).toBeTruthy();

    findButtonByIcon('fa-check').click();

    const result = await pickerPromise;

    expect(result.didCancel).toBeUndefined();
    expect(result.assets).toHaveLength(1);
    expect(result.assets?.[0]?.uri).toBe(
      'data:image/png;base64,QUJDREVGR0hJSktMTU5PUA==',
    );
    expect(callback).toHaveBeenCalledTimes(1);
    expect(callback).toHaveBeenLastCalledWith(
      expect.objectContaining({assets: expect.any(Array)}),
    );

    // Same cleanup path releases the live stream, removes the mask and drops
    // the session registration.
    expect(stopTrack).toHaveBeenCalledTimes(1);
    expect(document.body.querySelector('button')).toBeNull();
    expect(getActiveCameraSessions()).toHaveLength(0);
  });

  it('流已回来后撤回：当前流经同一收尾立即停止，只回调一次取消结果', async () => {
    const {stream, stopTrack} = createFakeStream();
    getUserMediaMock.mockResolvedValue(stream);

    const callback = jest.fn();
    const pickerPromise = camera({mediaType: 'photo'}, callback);

    await flushMacrotasks();
    expect(stopTrack).not.toHaveBeenCalled();

    findButtonByIcon('fa-close').click();

    await expect(pickerPromise).resolves.toMatchObject({didCancel: true});
    expect(callback).toHaveBeenCalledTimes(1);
    expect(stopTrack).toHaveBeenCalledTimes(1);
    expect(document.body.querySelector('button')).toBeNull();
    expect(getActiveCameraSessions()).toHaveLength(0);
  });

  it('导出层传入撤回信号：信号触发撤回后，晚到的流同样被当场停止', async () => {
    const pendingStream = createDeferred<MediaStream>();
    const {stream: lateStream, stopTrack} = createFakeStream();
    getUserMediaMock.mockReturnValue(pendingStream.promise);

    const controller = new AbortController();
    const callback = jest.fn();
    const pickerPromise = camera(
      {mediaType: 'photo'},
      callback,
      controller.signal,
    );

    expect(getActiveCameraSessions()).toHaveLength(1);

    controller.abort();

    await expect(pickerPromise).resolves.toMatchObject({didCancel: true});
    expect(callback).toHaveBeenCalledTimes(1);
    expect(document.body.querySelector('button')).toBeNull();

    pendingStream.resolve(lateStream);
    await flushMacrotasks();

    expect(stopTrack).toHaveBeenCalledTimes(1);
    expect(callback).toHaveBeenCalledTimes(1);
    expect(getActiveCameraSessions()).toHaveLength(0);
  });

  it('连续多次先撤回后到流：每路晚到流都被释放，注册表不留会话', async () => {
    const cycleCount = 3;
    const arrivals: Array<{
      resolve: (stream: MediaStream) => void;
      stopTrack: jest.Mock;
    }> = [];

    getUserMediaMock.mockImplementation(() => {
      const pendingStream = createDeferred<MediaStream>();
      const {stream, stopTrack} = createFakeStream();
      arrivals.push({resolve: pendingStream.resolve, stopTrack});
      return pendingStream.promise.then(() => stream);
    });

    for (let cycle = 0; cycle < cycleCount; cycle += 1) {
      const callback = jest.fn();
      const pickerPromise = camera({mediaType: 'photo'}, callback);

      expect(getActiveCameraSessions()).toHaveLength(1);
      findButtonByIcon('fa-close').click();

      await expect(pickerPromise).resolves.toMatchObject({didCancel: true});
      expect(callback).toHaveBeenCalledTimes(1);
      expect(getActiveCameraSessions()).toHaveLength(0);
    }

    expect(getUserMediaMock).toHaveBeenCalledTimes(cycleCount);

    arrivals.forEach((arrival) => arrival.resolve({} as MediaStream));
    await flushMacrotasks();

    arrivals.forEach((arrival) => {
      expect(arrival.stopTrack).toHaveBeenCalledTimes(1);
    });
    expect(getActiveCameraSessions()).toHaveLength(0);
    expect(document.body.querySelector('button')).toBeNull();
  });
});
