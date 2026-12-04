import {Platform} from 'react-native';

import {
  CameraOptions,
  ImageLibraryOptions,
  Callback,
  ImagePickerResponse,
} from './types';
import {
  imageLibrary as nativeImageLibrary,
  camera as nativeCamera,
} from './platforms/native';
import {
  imageLibrary as webImageLibrary,
  camera as webCamera,
} from './platforms/web';
import type {WithdrawSignalInput} from './platforms/webCameraSession';

export * from './types';
export * from './platforms/webCameraSession';

export function launchCamera(
  options: CameraOptions,
  callback?: Callback,
  withdrawSignal?: WithdrawSignalInput,
): Promise<ImagePickerResponse> {
  return Platform.OS === 'web'
    ? webCamera(options, callback, withdrawSignal)
    : nativeCamera(options, callback);
}

export function launchImageLibrary(
  options: ImageLibraryOptions,
  callback?: Callback,
): Promise<ImagePickerResponse> {
  return Platform.OS === 'web'
    ? webImageLibrary(options, callback)
    : nativeImageLibrary(options, callback);
}
