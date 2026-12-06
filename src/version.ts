declare const __APP_BUILD_SHA__: string | undefined;

export const APP_VERSION = '2.0.0-exp';
export const APP_BUILD_SHA =
  typeof __APP_BUILD_SHA__ === 'string' && __APP_BUILD_SHA__.trim()
    ? __APP_BUILD_SHA__.trim()
    : 'dev';
export const APP_VERSION_LABEL =
  APP_BUILD_SHA && APP_BUILD_SHA !== 'dev'
    ? `${APP_VERSION}+${APP_BUILD_SHA}`
    : APP_VERSION;
