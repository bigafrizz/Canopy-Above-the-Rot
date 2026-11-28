import { describe, expect, it } from 'vitest';
import {
  UpdateManager,
  compareSemver,
  pickDownloadUrlForRuntime,
  type GitHubReleasePayload,
} from '../versionUpdater.js';

describe('versionUpdater & live release recognition', () => {
  it('compares semantic versions accurately including v-prefixes and double digits', () => {
    expect(compareSemver('v0.2.0', '0.1.0')).toBeGreaterThan(0);
    expect(compareSemver('0.10.0', '0.2.9')).toBeGreaterThan(0);
    expect(compareSemver('1.0.0', '1.0.0')).toBe(0);
    expect(compareSemver('0.1.0', 'v0.1.1')).toBeLessThan(0);
  });

  it('selects matching .apk or .exe release asset URLs for native runtimes', () => {
    const release: GitHubReleasePayload = {
      tag_name: 'v0.2.0',
      html_url: 'https://github.com/bigafrizz/Canopy-Above-the-Rot/releases/tag/v0.2.0',
      assets: [
        {
          name: 'Canopy-Above-the-Rot-Android.apk',
          browser_download_url: 'https://example.com/Canopy-Above-the-Rot-Android.apk',
        },
        {
          name: 'Canopy-Above-the-Rot-Windows.exe',
          browser_download_url: 'https://example.com/Canopy-Above-the-Rot-Windows.exe',
        },
      ],
    };

    expect(pickDownloadUrlForRuntime(release, 'android_apk')).toBe(
      'https://example.com/Canopy-Above-the-Rot-Android.apk',
    );
    expect(pickDownloadUrlForRuntime(release, 'windows_exe')).toBe(
      'https://example.com/Canopy-Above-the-Rot-Windows.exe',
    );
    expect(pickDownloadUrlForRuntime(release, 'pwa')).toBe(release.html_url);
  });

  it('detects newer GitHub releases and handles offline errors gracefully', async () => {
    const updater = new UpdateManager('0.1.0', 'bigafrizz/Canopy-Above-the-Rot');

    const mockFetchNew = (async () =>
      ({
        ok: true,
        json: async () => ({
          tag_name: 'v0.2.0',
          html_url: 'https://github.com/bigafrizz/Canopy-Above-the-Rot/releases/tag/v0.2.0',
          assets: [],
        }),
      }) as unknown as Response) as typeof fetch;

    const info = await updater.checkForUpdates(mockFetchNew);
    expect(info.available).toBe(true);
    expect(info.source).toBe('github_release');
    expect(info.latestVersion).toBe('0.2.0');

    const mockFetchOffline = (async () => {
      throw new Error('offline');
    }) as unknown as typeof fetch;

    const offlineInfo = await updater.checkForUpdates(mockFetchOffline);
    expect(offlineInfo.available).toBe(false);
    expect(offlineInfo.source).toBe('none');
  });
});
