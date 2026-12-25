/**
 * YouTube InnerTube client profiles and authentication helpers.
 * Faithfully ported from Inspiration/YumaPlayer-main YouTubeClient.kt + InnerTubeHttp.kt.
 */

import SHA1 from 'crypto-js/sha1';

export const ORIGIN_YOUTUBE_MUSIC = 'https://music.youtube.com';
export const REFERER_YOUTUBE_MUSIC = `${ORIGIN_YOUTUBE_MUSIC}/`;
export const ORIGIN_YOUTUBE = 'https://www.youtube.com';
export const REFERER_YOUTUBE = `${ORIGIN_YOUTUBE}/`;
export const REFERER_YOUTUBE_TV = `${ORIGIN_YOUTUBE}/tv`;

const USER_AGENT_WEB =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36';
const USER_AGENT_WEB_REMIX =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:140.0) Gecko/20100101 Firefox/140.0';

export type InnerTubeClientKey =
  | 'VISIONOS'
  | 'IOS'
  | 'MOBILE'
  | 'ANDROID_MUSIC'
  | 'IOS_MUSIC'
  | 'ANDROID_VR_1_65_10'
  | 'ANDROID_VR_NO_AUTH'
  | 'ANDROID_VR_1_61_48'
  | 'ANDROID_VR_1_43_32'
  | 'ANDROID_CREATOR'
  | 'ANDROID_TESTSUITE'
  | 'ANDROID_UNPLUGGED'
  | 'IPADOS'
  | 'TVHTML5'
  | 'TVHTML5_SIMPLY_EMBEDDED_PLAYER'
  | 'WEB'
  | 'WEB_CREATOR'
  | 'WEB_REMIX';

export interface InnerTubeClientProfile {
  key: InnerTubeClientKey;
  clientName: string;
  clientVersion: string;
  clientId: string;
  userAgent: string;
  osName?: string;
  osVersion?: string;
  deviceMake?: string;
  deviceModel?: string;
  androidSdkVersion?: string;
  buildId?: string;
  cronetVersion?: string;
  packageName?: string;
  friendlyName?: string;
  loginSupported: boolean;
  loginRequired: boolean;
  useSignatureTimestamp: boolean;
  useWebPoTokens: boolean;
  isEmbedded: boolean;
}

export interface InnerTubeLocale {
  hl: string;
  gl: string;
}

export interface InnerTubeAuthState {
  cookie: string | null;
  visitorData: string | null;
  dataSyncId: string | null;
}

export const DEFAULT_LOCALE: InnerTubeLocale = {
  hl: 'en',
  gl: 'US',
};

export const INNERTUBE_CLIENTS: Record<InnerTubeClientKey, InnerTubeClientProfile> = {
  VISIONOS: {
    key: 'VISIONOS',
    clientName: 'VISIONOS',
    clientVersion: '1.02',
    clientId: '101',
    userAgent:
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 15_7_3) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15',
    osName: 'visionOS',
    osVersion: '26.5.23O471',
    deviceMake: 'Apple',
    deviceModel: 'RealityDevice17,1',
    friendlyName: 'visionOS',
    loginSupported: false,
    loginRequired: false,
    useSignatureTimestamp: false,
    useWebPoTokens: false,
    isEmbedded: false,
  },
  IOS: {
    key: 'IOS',
    clientName: 'IOS',
    clientVersion: '20.10.4',
    clientId: '5',
    userAgent: 'com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)',
    osName: 'iPhone',
    osVersion: '18.3.2.22D82',
    deviceMake: 'Apple',
    deviceModel: 'iPhone16,2',
    friendlyName: 'iOS',
    loginSupported: false,
    loginRequired: false,
    useSignatureTimestamp: false,
    useWebPoTokens: false,
    isEmbedded: false,
  },
  MOBILE: {
    key: 'MOBILE',
    clientName: 'ANDROID',
    clientVersion: '20.10.38',
    clientId: '3',
    userAgent:
      'com.google.android.youtube/20.10.38 (Linux; U; Android 14; en_US; Pixel 8) gzip',
    osName: 'Android',
    osVersion: '14',
    deviceMake: 'Google',
    deviceModel: 'Pixel 8',
    androidSdkVersion: '34',
    friendlyName: 'Android Mobile',
    loginSupported: false,
    loginRequired: false,
    useSignatureTimestamp: false,
    useWebPoTokens: false,
    isEmbedded: false,
  },
  ANDROID_MUSIC: {
    key: 'ANDROID_MUSIC',
    clientName: 'ANDROID_MUSIC',
    clientVersion: '7.27.52',
    clientId: '21',
    userAgent:
      'com.google.android.apps.youtube.music/7.27.52 (Linux; U; Android 15; en_US; Pixel 9 Pro; Build/AP4A.250205.002; Cronet/132.0.6834.79) gzip',
    osName: 'Android',
    osVersion: '15',
    deviceMake: 'Google',
    deviceModel: 'Pixel 9 Pro',
    androidSdkVersion: '35',
    buildId: 'AP4A.250205.002',
    cronetVersion: '132.0.6834.79',
    packageName: 'com.google.android.apps.youtube.music',
    friendlyName: 'Android Music',
    loginSupported: true,
    loginRequired: false,
    useSignatureTimestamp: true,
    useWebPoTokens: false,
    isEmbedded: false,
  },
  IOS_MUSIC: {
    key: 'IOS_MUSIC',
    clientName: 'IOS_MUSIC',
    clientVersion: '7.27.0',
    clientId: '26',
    userAgent: 'com.google.ios.youtubemusic/7.27.0 (iPhone16,2; U; CPU iOS 17_5_1 like Mac OS X;)',
    osName: 'iOS',
    osVersion: '17.5.1.21F90',
    deviceMake: 'Apple',
    deviceModel: 'iPhone16,2',
    friendlyName: 'iOS Music',
    loginSupported: false,
    loginRequired: false,
    useSignatureTimestamp: false,
    useWebPoTokens: false,
    isEmbedded: false,
  },
  ANDROID_VR_1_65_10: {
    key: 'ANDROID_VR_1_65_10',
    clientName: 'ANDROID_VR',
    clientVersion: '1.65.10',
    clientId: '28',
    userAgent:
      'com.google.android.apps.youtube.vr.oculus/1.65.10 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip',
    osName: 'Android',
    osVersion: '12L',
    deviceMake: 'Oculus',
    deviceModel: 'Quest 3',
    androidSdkVersion: '32',
    buildId: 'SQ3A.220605.009.A1',
    packageName: 'com.google.android.apps.youtube.vr.oculus',
    friendlyName: 'Android VR 1.65',
    loginSupported: false,
    loginRequired: false,
    useSignatureTimestamp: false,
    useWebPoTokens: false,
    isEmbedded: false,
  },
  ANDROID_VR_NO_AUTH: {
    key: 'ANDROID_VR_NO_AUTH',
    clientName: 'ANDROID_VR',
    clientVersion: '1.37',
    clientId: '28',
    userAgent:
      'com.google.android.apps.youtube.vr.oculus/1.37 (Linux; U; Android 12; en_US; Quest 3; Build/SQ3A.220605.009.A1; Cronet/107.0.5284.2)',
    osName: 'Android',
    osVersion: '12',
    deviceMake: 'Oculus',
    deviceModel: 'Quest 3',
    androidSdkVersion: '32',
    friendlyName: 'Android VR (No Auth)',
    loginSupported: false,
    loginRequired: false,
    useSignatureTimestamp: false,
    useWebPoTokens: false,
    isEmbedded: false,
  },
  ANDROID_VR_1_61_48: {
    key: 'ANDROID_VR_1_61_48',
    clientName: 'ANDROID_VR',
    clientVersion: '1.61.48',
    clientId: '28',
    userAgent:
      'com.google.android.apps.youtube.vr.oculus/1.61.48 (Linux; U; Android 12; en_US; Quest 3; Build/SQ3A.220605.009.A1; Cronet/132.0.6808.3)',
    osName: 'Android',
    osVersion: '12',
    deviceMake: 'Oculus',
    deviceModel: 'Quest 3',
    androidSdkVersion: '32',
    buildId: 'SQ3A.220605.009.A1',
    cronetVersion: '132.0.6808.3',
    packageName: 'com.google.android.apps.youtube.vr.oculus',
    friendlyName: 'Android VR 1.61',
    loginSupported: false,
    loginRequired: false,
    useSignatureTimestamp: false,
    useWebPoTokens: false,
    isEmbedded: false,
  },
  ANDROID_VR_1_43_32: {
    key: 'ANDROID_VR_1_43_32',
    clientName: 'ANDROID_VR',
    clientVersion: '1.43.32',
    clientId: '28',
    userAgent:
      'com.google.android.apps.youtube.vr.oculus/1.43.32 (Linux; U; Android 12; en_US; Quest 3; Build/SQ3A.220605.009.A1; Cronet/107.0.5284.2)',
    osName: 'Android',
    osVersion: '12',
    deviceMake: 'Oculus',
    deviceModel: 'Quest 3',
    androidSdkVersion: '32',
    buildId: 'SQ3A.220605.009.A1',
    cronetVersion: '107.0.5284.2',
    packageName: 'com.google.android.apps.youtube.vr.oculus',
    friendlyName: 'Android VR 1.43',
    loginSupported: false,
    loginRequired: false,
    useSignatureTimestamp: false,
    useWebPoTokens: false,
    isEmbedded: false,
  },
  ANDROID_CREATOR: {
    key: 'ANDROID_CREATOR',
    clientName: 'ANDROID_CREATOR',
    clientVersion: '23.47.101',
    clientId: '14',
    userAgent:
      'com.google.android.apps.youtube.creator/23.47.101 (Linux; U; Android 15; en_US; Pixel 9 Pro Fold; Build/AP3A.241005.015.A2; Cronet/132.0.6779.0)',
    osName: 'Android',
    osVersion: '15',
    deviceMake: 'Google',
    deviceModel: 'Pixel 9 Pro Fold',
    androidSdkVersion: '35',
    buildId: 'AP3A.241005.015.A2',
    cronetVersion: '132.0.6779.0',
    packageName: 'com.google.android.apps.youtube.creator',
    friendlyName: 'Android Studio',
    loginSupported: true,
    loginRequired: false,
    useSignatureTimestamp: true,
    useWebPoTokens: false,
    isEmbedded: false,
  },
  ANDROID_TESTSUITE: {
    key: 'ANDROID_TESTSUITE',
    clientName: 'ANDROID_TESTSUITE',
    clientVersion: '1.9',
    clientId: '30',
    userAgent:
      'com.google.android.youtube/1.9 (Linux; U; Android 15; en_US; Pixel 9 Pro; Build/AP4A.250205.002) gzip',
    osName: 'Android',
    osVersion: '15',
    deviceMake: 'Google',
    deviceModel: 'Pixel 9 Pro',
    androidSdkVersion: '35',
    friendlyName: 'Android TestSuite',
    loginSupported: false,
    loginRequired: false,
    useSignatureTimestamp: false,
    useWebPoTokens: false,
    isEmbedded: false,
  },
  ANDROID_UNPLUGGED: {
    key: 'ANDROID_UNPLUGGED',
    clientName: 'ANDROID_UNPLUGGED',
    clientVersion: '8.49.0',
    clientId: '29',
    userAgent:
      'com.google.android.apps.youtube.unplugged/8.49.0 (Linux; U; Android 15; en_US; Pixel 9 Pro; Build/AP4A.250205.002; Cronet/132.0.6834.79) gzip',
    osName: 'Android',
    osVersion: '15',
    deviceMake: 'Google',
    deviceModel: 'Pixel 9 Pro',
    androidSdkVersion: '35',
    friendlyName: 'Android TV',
    loginSupported: true,
    loginRequired: false,
    useSignatureTimestamp: true,
    useWebPoTokens: false,
    isEmbedded: false,
  },
  IPADOS: {
    key: 'IPADOS',
    clientName: 'IOS',
    clientVersion: '19.22.3',
    clientId: '5',
    userAgent:
      'com.google.ios.youtube/19.22.3 (iPad7,6; U; CPU iPadOS 17_7_10 like Mac OS X; en-US)',
    osName: 'iPadOS',
    osVersion: '17.7.10.21H450',
    deviceMake: 'Apple',
    deviceModel: 'iPad7,6',
    packageName: 'com.google.ios.youtube',
    friendlyName: 'iPadOS',
    loginSupported: false,
    loginRequired: false,
    useSignatureTimestamp: false,
    useWebPoTokens: false,
    isEmbedded: false,
  },
  TVHTML5: {
    key: 'TVHTML5',
    clientName: 'TVHTML5',
    clientVersion: '7.20260114.00.00',
    clientId: '7',
    userAgent:
      'Mozilla/5.0(SMART-TV; Linux; Tizen 4.0.0.2) AppleWebkit/605.1.15 (KHTML, like Gecko) SamsungBrowser/9.2 TV Safari/605.1.15',
    friendlyName: 'TV HTML5',
    loginSupported: true,
    loginRequired: true,
    useSignatureTimestamp: true,
    useWebPoTokens: false,
    isEmbedded: false,
  },
  TVHTML5_SIMPLY_EMBEDDED_PLAYER: {
    key: 'TVHTML5_SIMPLY_EMBEDDED_PLAYER',
    clientName: 'TVHTML5_SIMPLY_EMBEDDED_PLAYER',
    clientVersion: '2.0',
    clientId: '85',
    userAgent:
      'Mozilla/5.0 (PlayStation; PlayStation 4/12.02) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/15.4 Safari/605.1.15',
    friendlyName: 'TV HTML5 Embedded',
    loginSupported: true,
    loginRequired: true,
    useSignatureTimestamp: true,
    useWebPoTokens: false,
    isEmbedded: true,
  },
  WEB: {
    key: 'WEB',
    clientName: 'WEB',
    clientVersion: '2.20260708.00.00',
    clientId: '1',
    userAgent: USER_AGENT_WEB,
    friendlyName: 'Web',
    loginSupported: false,
    loginRequired: false,
    useSignatureTimestamp: false,
    useWebPoTokens: false,
    isEmbedded: false,
  },
  WEB_CREATOR: {
    key: 'WEB_CREATOR',
    clientName: 'WEB_CREATOR',
    clientVersion: '1.20260114.00.00',
    clientId: '62',
    userAgent: USER_AGENT_WEB,
    friendlyName: 'Web Creator',
    loginSupported: true,
    loginRequired: true,
    useSignatureTimestamp: true,
    useWebPoTokens: false,
    isEmbedded: false,
  },
  WEB_REMIX: {
    key: 'WEB_REMIX',
    clientName: 'WEB_REMIX',
    clientVersion: '1.20261006.10.00',
    clientId: '67',
    userAgent: USER_AGENT_WEB_REMIX,
    friendlyName: 'Web Music (YouTube Music)',
    loginSupported: true,
    loginRequired: false,
    useSignatureTimestamp: true,
    useWebPoTokens: true,
    isEmbedded: false,
  },
};

export const ALL_CLIENT_KEYS: readonly InnerTubeClientKey[] = Object.keys(
  INNERTUBE_CLIENTS
) as InnerTubeClientKey[];

export const DEFAULT_STREAM_CLIENT_LADDER: readonly InnerTubeClientKey[] = [
  'VISIONOS',
  'ANDROID_MUSIC',
  'IOS_MUSIC',
  'IPADOS',
  'TVHTML5_SIMPLY_EMBEDDED_PLAYER',
  'ANDROID_TESTSUITE',
  'ANDROID_CREATOR',
  'ANDROID_UNPLUGGED',
  'TVHTML5',
  'WEB_REMIX',
  'WEB',
  'WEB_CREATOR',
];

let authState: InnerTubeAuthState = {
  cookie: null,
  visitorData: null,
  dataSyncId: null,
};

export function setInnerTubeAuth(state: Partial<InnerTubeAuthState>): void {
  authState = {
    cookie: state.cookie !== undefined ? state.cookie?.trim() || null : authState.cookie,
    visitorData:
      state.visitorData !== undefined ? state.visitorData?.trim() || null : authState.visitorData,
    dataSyncId:
      state.dataSyncId !== undefined ? state.dataSyncId?.trim() || null : authState.dataSyncId,
  };
}

export function getInnerTubeAuth(): InnerTubeAuthState {
  return { ...authState };
}

export function clearInnerTubeAuth(): void {
  authState = {
    cookie: null,
    visitorData: null,
    dataSyncId: null,
  };
}

export function extractCookieValue(cookie: string, name: string): string | null {
  if (!cookie) return null;
  const parts = cookie.split(';');
  for (const part of parts) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    if (key === name) {
      const value = part.slice(idx + 1).trim();
      return value || null;
    }
  }
  return null;
}

export function getYouTubeLoginCookieValue(cookie: string | null | undefined): string | null {
  if (!cookie) return null;
  return (
    extractCookieValue(cookie, 'SAPISID') ||
    extractCookieValue(cookie, '__Secure-3PAPISID') ||
    extractCookieValue(cookie, '__Secure-1PAPISID') ||
    extractCookieValue(cookie, 'APISID') ||
    null
  );
}

export function hasLoginCookie(cookie?: string | null): boolean {
  const c = cookie ?? authState.cookie;
  return Boolean(getYouTubeLoginCookieValue(c));
}

/**
 * Builds YouTube's `SAPISIDHASH <ts>_<sha1>` Authorization header value.
 */
export function buildSapisidHash(
  cookie: string,
  origin: string = ORIGIN_YOUTUBE_MUSIC,
  timestampSec: number = Math.floor(Date.now() / 1000)
): string | null {
  const sapisid = getYouTubeLoginCookieValue(cookie);
  if (!sapisid) return null;
  const digest = SHA1(`${timestampSec} ${sapisid} ${origin}`).toString();
  return `SAPISIDHASH ${timestampSec}_${digest}`;
}

export function getClientOrigin(client: InnerTubeClientProfile): string {
  switch (client.clientName.toUpperCase()) {
    case 'WEB':
    case 'TVHTML5':
    case 'TVHTML5_SIMPLY_EMBEDDED_PLAYER':
    case 'TVHTML5_SIMPLY':
    case 'VISIONOS':
    case 'IOS':
    case 'ANDROID':
    case 'ANDROID_VR':
      return ORIGIN_YOUTUBE;
    default:
      return ORIGIN_YOUTUBE_MUSIC;
  }
}

export function getClientReferer(client: InnerTubeClientProfile): string {
  switch (client.clientName.toUpperCase()) {
    case 'WEB':
    case 'VISIONOS':
    case 'IOS':
    case 'ANDROID':
    case 'ANDROID_VR':
      return REFERER_YOUTUBE;
    case 'TVHTML5':
    case 'TVHTML5_SIMPLY_EMBEDDED_PLAYER':
    case 'TVHTML5_SIMPLY':
      return REFERER_YOUTUBE_TV;
    default:
      return REFERER_YOUTUBE_MUSIC;
  }
}

export function getClientApiUrl(client: InnerTubeClientProfile, endpoint: string): string {
  const origin = getClientOrigin(client);
  return `${origin}/youtubei/v1/${endpoint}?prettyPrint=false`;
}

export function buildClientContext(
  client: InnerTubeClientProfile,
  opts?: {
    locale?: InnerTubeLocale;
    visitorData?: string | null;
    dataSyncId?: string | null;
    embedVideoId?: string | null;
    includeLogin?: boolean;
  }
): Record<string, unknown> {
  const locale = opts?.locale ?? DEFAULT_LOCALE;
  const visitorData =
    opts?.visitorData !== undefined ? opts.visitorData : authState.visitorData;
  const includeLogin = opts?.includeLogin ?? true;
  const dataSyncId =
    includeLogin && client.loginSupported ? opts?.dataSyncId ?? authState.dataSyncId : null;

  const clientObj: Record<string, unknown> = {
    clientName: client.clientName,
    clientVersion: client.clientVersion,
    hl: locale.hl,
    gl: locale.gl,
  };
  if (client.osName) clientObj.osName = client.osName;
  if (client.osVersion) clientObj.osVersion = client.osVersion;
  if (client.deviceMake) clientObj.deviceMake = client.deviceMake;
  if (client.deviceModel) clientObj.deviceModel = client.deviceModel;
  if (client.androidSdkVersion) clientObj.androidSdkVersion = Number(client.androidSdkVersion);
  if (visitorData) clientObj.visitorData = visitorData;

  const context: Record<string, unknown> = {
    client: clientObj,
    user: dataSyncId ? { onBehalfOfUser: dataSyncId } : {},
  };

  if (client.isEmbedded && opts?.embedVideoId) {
    context.thirdParty = {
      embedUrl: `https://www.youtube.com/watch?v=${opts.embedVideoId}`,
    };
  }

  return context;
}

export function buildClientHeaders(
  client: InnerTubeClientProfile,
  opts?: {
    setLogin?: boolean;
    visitorData?: string | null;
    cookie?: string | null;
    minimalHeaders?: boolean;
  }
): Record<string, string> {
  const origin = getClientOrigin(client);
  const referer = getClientReferer(client);
  const cookie = opts?.cookie !== undefined ? opts.cookie : authState.cookie;
  const visitorData = opts?.visitorData !== undefined ? opts.visitorData : authState.visitorData;
  const setLogin = opts?.setLogin ?? true;

  if (opts?.minimalHeaders) {
    const minimal: Record<string, string> = {
      'Content-Type': 'application/json',
      'User-Agent': client.userAgent,
      'X-YouTube-Client-Name': client.clientId,
      'X-YouTube-Client-Version': client.clientVersion,
      Origin: origin,
    };
    if (visitorData) {
      minimal['X-Goog-Visitor-Id'] = visitorData;
    }
    return minimal;
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
    'User-Agent': client.userAgent,
    'X-Goog-Api-Format-Version': '1',
    'X-YouTube-Client-Name': client.clientId,
    'X-YouTube-Client-Version': client.clientVersion,
    'X-Origin': origin,
    Origin: origin,
    Referer: referer,
  };

  if (visitorData) {
    headers['X-Goog-Visitor-Id'] = visitorData;
  }

  if (setLogin && client.loginSupported && cookie) {
    headers.Cookie = cookie;
    const sapisidHash = buildSapisidHash(cookie, origin);
    if (sapisidHash) {
      headers.Authorization = sapisidHash;
    }
  }

  return headers;
}
