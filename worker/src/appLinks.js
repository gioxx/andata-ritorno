// Store apps open invite and licence links themselves (Android App Links, iOS Universal Links).
// Without the app installed the same links keep opening the web app, as before.

// Only these paths go to the app: everything else (the app itself, /unlock after a payment) stays web.
export const APP_LINK_PATHS = ['/join', '/licence'];

// SHA-256 of the certificates that sign the Android app: the upload key, which signs the APK
// published on GitHub Releases as is (android-release workflow checks the same value); Google
// Play's app signing key (Play Console > App integrity > App signing; installs from Play); the
// fixed debug key (app/android/app/debug.p12; test builds).
export const DIRECT_APK_CERT = '73:3C:F0:0B:BD:5F:1C:18:1C:47:20:B7:AA:13:BA:9F:67:7F:E5:39:30:37:A4:7F:38:A4:E0:87:C2:C8:C2:FB';
const ANDROID_CERTS = [
  DIRECT_APK_CERT,
  'FB:70:47:E8:D1:D6:19:B6:93:D9:C2:71:6C:5E:EE:9F:22:31:67:EE:07:C7:37:5D:7F:96:88:E3:A1:EB:7C:76',
  '15:BE:B5:B6:C4:AC:96:98:56:F6:81:E8:1F:45:6B:7D:80:D0:ED:DD:08:F9:DD:F8:EA:16:67:C2:CF:70:11:81',
];
const ANDROID_PACKAGE = 'org.gxware.ar';
const IOS_APP_ID = '4P8X23N73V.org.gxware.ar'; // Team ID . bundle id

export const assetLinks = () => [
  {
    relation: ['delegate_permission/common.handle_all_urls'],
    target: { namespace: 'android_app', package_name: ANDROID_PACKAGE, sha256_cert_fingerprints: ANDROID_CERTS },
  },
];

export const appleAppSiteAssociation = () => ({
  applinks: {
    details: [{ appIDs: [IOS_APP_ID], components: APP_LINK_PATHS.map((p) => ({ '/': p, comment: `${p} links` })) }],
  },
});

/** The two verification files, or null for any other path. */
export function appLinkFile(pathname) {
  const body = pathname === '/.well-known/assetlinks.json' ? assetLinks()
    : pathname === '/.well-known/apple-app-site-association' ? appleAppSiteAssociation()
    : null;
  if (!body) return null;
  return new Response(JSON.stringify(body), {
    headers: { 'content-type': 'application/json', 'cache-control': 'public, max-age=3600', 'x-content-type-options': 'nosniff' },
  });
}
