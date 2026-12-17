import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { tsImport } from 'tsx/esm/api';
import { normalizeMemberApps } from '../src/memberApps.ts';
import { parseMemberApps, publicMemberApps } from '../server/memberApps.ts';
import { readFileSync } from 'node:fs';

test('member app settings validate links, retain independent toggles, and hide disabled links', () => {
  const defaults = normalizeMemberApps();
  assert.equal(publicMemberApps(defaults), null);
  assert.throws(() => parseMemberApps({ emby: { enabled: true } }), /Emby link/);
  assert.throws(() => parseMemberApps({ plex: { enabled: true } }), /Discord/);
  assert.throws(() => parseMemberApps({ plex: { enabled: 'yes' } }), /enable Plex/);
  for (const url of ['javascript:alert(1)', 'data:text/html,hello', '//example.org', 'https://user:password@example.org'])
    assert.throws(() => parseMemberApps({ emby: { url } }), /HTTP or HTTPS/);
  assert.throws(() => parseMemberApps({ unknown: {} }), /Unknown/);
  assert.throws(() => parseMemberApps([]), /Invalid/);
  const emby = parseMemberApps({ emby: { enabled: true, url: ' http://emby.lan:8096 ' } });
  assert.equal(emby.emby.url, 'http://emby.lan:8096');
  const all = parseMemberApps({
    jellyfin: { enabled: true, url: 'https://jellyfin.example.org' },
    plex: { enabled: true, url: '' }, discordInviteUrl: 'https://discord.gg/example',
  }, emby);
  assert.equal(all.emby.enabled, true);
  assert.equal(all.jellyfin.enabled, true);
  assert.equal(all.plex.enabled, true);
  // Legacy mobile server address is ignored, stored or submitted.
  const mobile = parseMemberApps({ jellyfin: { setupUrl: 'https://mobile.example.org/jellyfin' } }, all);
  assert.equal('setupUrl' in mobile.jellyfin, false);
  assert.equal(mobile.jellyfin.url, all.jellyfin.url);
  const legacyStored = normalizeMemberApps({ emby: { enabled: true, url: 'https://emby.example.org', setupUrl: 'https://mobile.example.org' } });
  assert.equal('setupUrl' in legacyStored.emby, false);
  const disabled = parseMemberApps({ emby: { enabled: false } }, all);
  assert.equal(disabled.emby.url, emby.emby.url);
  const visible = publicMemberApps(disabled);
  assert.equal(visible.emby.url, '');
  assert.equal(visible.jellyfin.url, all.jellyfin.url);
  assert.equal(disabled.emby.url, emby.emby.url, 'publishing must not mutate saved settings');
});

test('member app cards hide disabled services and offer Plex invitations through Discord', async () => {
  const { MemberApps } = await tsImport('../src/components/MemberApps.tsx', import.meta.url);
  const config = parseMemberApps({
    emby: { enabled: true, url: 'https://emby.example.org' },
    jellyfin: { enabled: false, url: 'https://hidden.example.org' },
    plex: { enabled: true, url: 'https://plex.example.org' },
    discordInviteUrl: 'https://discord.gg/example',
  });
  const render = (config, active = true) => renderToStaticMarkup(React.createElement(MemberApps, { config, username: 'alex', active }));
  const html = render(config);
  assert.match(html, /Your apps/);
  assert.match(html, /aria-label="Launch Emby"/);
  assert.match(html, /href="https:\/\/emby.example.org"/);
  assert.match(html, />Discord</);
  assert.doesNotMatch(html, /Get invited on|Open Plex|<details|<textarea|Password:/);
  assert.match(html, /href="https:\/\/discord.gg\/example"/);
  assert.match(html, /aria-label="Launch Plex"/);
  assert.match(html, /alex/);
  assert.match(html, /Download Emby for Android/);
  assert.match(html, /Download Emby for iOS/);
  assert.match(html, /Download Plex for Android/);
  assert.match(html, /com.plexapp.android/);
  assert.match(html, /id992180193/);
  assert.ok(html.includes('aria-label="Emby server" value="https://emby.example.org"'));
  assert.match(html, /aria-label="Emby username" value="alex"/);
  assert.equal((html.match(/<input/g) || []).length, 2);
  assert.match(html, /Copy Emby server/);
  assert.match(html, /Copy Emby username/);
  assert.equal((html.match(/Use your membership password/g) || []).length, 1);
  assert.equal((html.match(/class="portal-app-setup"/g) || []).length, 2);
  assert.doesNotMatch(html, /Jellyfin|hidden.example.org/);
  const inactive = render(config, false);
  assert.match(inactive, /Activate your membership/);
  assert.doesNotMatch(inactive, /portal-app-open/);
  assert.doesNotMatch(inactive, /<input|Copy Emby|portal-app-discord/);
  const jellyfin = render(parseMemberApps({ jellyfin: { enabled: true, url: 'https://jellyfin.example.org' } }));
  assert.match(jellyfin, /org.jellyfin.mobile/);
  assert.match(jellyfin, /id1480192618/);
  assert.ok(jellyfin.includes('value="https://jellyfin.example.org"'));
  const plexOnly = render(parseMemberApps({plex:{enabled:true,url:''},discordInviteUrl:'https://discord.gg/plex'}));
  assert.ok(plexOnly.includes('href="https://app.plex.tv/desktop/"'));
  assert.doesNotMatch(plexOnly, /<input|membership password/);
  assert.equal(render(normalizeMemberApps()), '');
  assert.equal(render(null), '');
  // Member-facing order follows the admin card order / scan priority.
  const ordered = publicMemberApps(config, { scanPriority: ['plex', 'jellyfin', 'emby'] });
  assert.deepEqual(ordered.order, ['plex', 'jellyfin', 'emby']);
  const orderedHtml = render(ordered);
  assert.ok(orderedHtml.indexOf('Launch Plex') < orderedHtml.indexOf('Launch Emby'));
});

test('administration exposes one independent enable control for every app', async () => {
  const { MemberAppsSettings } = await tsImport('../src/components/MemberAppsSettings.tsx', import.meta.url);
  const config = parseMemberApps({ jellyfin: { enabled: true, url: 'https://jellyfin.example.org' } });
  const html = renderToStaticMarkup(React.createElement(MemberAppsSettings, { initial: config, onSaved: async () => {} }));
  assert.equal((html.match(/type="checkbox"/g) || []).length, 3);
  assert.match(html, /aria-label="Enable Emby"/);
  assert.match(html, /aria-label="Enable Jellyfin" checked=""/);
  assert.match(html, /aria-label="Enable Plex"/);
  assert.doesNotMatch(html, /Discord invite or support link/);
  assert.match(html, /Set the invite link in the Discord tab/);
  assert.doesNotMatch(html, /Mobile server address/);
  assert.equal((html.match(/type="password"/g) || []).length, 3);
  assert.match(html, /aria-label="Jellyfin library credential"/);
  assert.match(html, /Plex token/);
  assert.equal((html.match(/Refresh stats/g) || []).length, 3);
  assert.equal((html.match(/Test connection/g) || []).length, 3);
  assert.doesNotMatch(html, /Check link/);
  // Compact card footer: no remove-saved-key control, Test + Refresh in
  // one row, and a successful test shows a checkmark in the button
  // instead of a separate Connected line.
  assert.doesNotMatch(html, /Remove saved/);
  const settingsSource = readFileSync(new URL('../src/components/MemberAppsSettings.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(settingsSource, /Remove saved|app-library-clear/);
  assert.match(settingsSource, /<Check size=\{14\}[^>]*\/>Connected/);
  assert.match(settingsSource, /testResult && !testResult\.ok/);
  assert.match(settingsSource, /clearCredential: false/); // API capability kept
  const memberCss = readFileSync(new URL('../src/components/member-apps.css', import.meta.url), 'utf8');
  assert.match(memberCss, /\.admin \.app-library-actions \{[^}]*flex-wrap: nowrap/);
  // Test + Refresh: equal halves, symmetrical gap, centred content.
  assert.match(memberCss, /\.app-library-actions \{[^}]*flex: 1 1 100%[^}]*align-items: stretch[^}]*gap: 8px/);
  assert.match(memberCss, /\.app-library-actions \.app-library-refresh \{[^}]*flex: 1 1 0[^}]*justify-content: center/);
  assert.match(memberCss, /\.admin \.app-library-actions \{[^}]*flex: 1 1 100%[^}]*gap: 8px[^}]*margin-left: 0/);
  assert.doesNotMatch(memberCss, /app-library-clear/);
  assert.match(html, /No library stats yet/);
  // Auto-refresh interval dropdown defaults to Monthly.
  assert.match(html, /aria-label="Library stats auto-refresh"/);
  for (const label of ['Never (manual only)', 'Daily', 'Weekly', 'Monthly'])
    assert.match(html, new RegExp('>' + label.replace(/[()]/g, '\\$&') + '<'));
  assert.match(html, /<option[^>]*value="monthly"[^>]*>Monthly<\/option>/);
  assert.equal((html.match(/selected=""/g) || []).length, 2); // Monthly + Estimate; priority is card order
  // Scan mode dropdown beside auto-refresh, defaulting to Estimate (fast).
  assert.match(html, /aria-label="Library scan mode"/);
  assert.match(html, />Estimate \(fast\)</);
  assert.match(html, /<option[^>]*value="estimate"[^>]*>Estimate \(fast\)<\/option>/);
  assert.match(html, /<option[^>]*value="exact"[^>]*>Exact<\/option>/);
  assert.ok(html.indexOf('aria-label="Library scan mode"') < html.indexOf('Save member apps'));
  // Card order is scan priority, reshuffled with left/right arrows (no
  // priority dropdowns; cards sit horizontally). Default Emby, Jellyfin, Plex.
  assert.doesNotMatch(html, /app-settings-heading|Choose what appears on member profiles/);
  // Auto-refresh interval sits bottom-left, same row as Save (right).
  assert.ok(html.indexOf('aria-label="Library stats auto-refresh"') > html.indexOf('Refresh stats'));
  assert.ok(html.indexOf('aria-label="Library stats auto-refresh"') < html.indexOf('Save member apps'));
  assert.doesNotMatch(html, /library scan priority|1st \(primary\)/);
  for (const name of ['Emby', 'Jellyfin', 'Plex']) {
    assert.match(html, new RegExp('aria-label="Move ' + name + ' left"'));
    assert.match(html, new RegExp('aria-label="Move ' + name + ' right"'));
  }
  assert.doesNotMatch(html, /aria-label="Move (Emby|Jellyfin|Plex) (up|down)"/);
  // Disabled ends: first card can't move left, last can't move right.
  assert.match(html, /aria-label="Move Emby left"[^>]*disabled=""/);
  assert.match(html, /aria-label="Move Plex right"[^>]*disabled=""/);
  assert.doesNotMatch(html, /aria-label="Move Jellyfin (left|right)"[^>]*disabled=""/);
  assert.ok(html.indexOf('aria-label="Enable Emby"') < html.indexOf('aria-label="Enable Jellyfin"'));
  assert.ok(html.indexOf('aria-label="Enable Jellyfin"') < html.indexOf('aria-label="Enable Plex"'));
  // A saved order renders cards in that order (left = primary), and a
  // running background scan shows no 'Scanning…' text (toast covers it).
  const reordered = renderToStaticMarkup(React.createElement(MemberAppsSettings, {
    initial: config, onSaved: async () => {},
    library: {
      refreshInterval: 'monthly', scanPriority: ['plex', 'jellyfin', 'emby'],
      scanStatus: { state: 'running', running: true, startedAt: '2026-12-16T00:00:00Z', finishedAt: null, source: 'plex', only: 'plex', trigger: 'manual', error: null, summary: null },
      emby: { serverUrl: '', hasCredential: false, stats: null },
      jellyfin: { serverUrl: '', hasCredential: false, stats: null },
      plex: { serverUrl: '', hasCredential: true, stats: null },
    },
  }));
  assert.ok(reordered.indexOf('aria-label="Enable Plex"') < reordered.indexOf('aria-label="Enable Jellyfin"'));
  assert.ok(reordered.indexOf('aria-label="Enable Jellyfin"') < reordered.indexOf('aria-label="Enable Emby"'));
  assert.doesNotMatch(reordered, /Scanning…/);
  // Refresh button keeps its label (no layout shift); its icon spins.
  assert.match(reordered, /library-scan-spinner[^>]*>[\s\S]*?Refresh stats/);
  assert.doesNotMatch(reordered, /Remove saved/);
  // Internal server address field (LAN scan), not the old label.
  assert.equal((html.match(/Internal server address \(optional\)/g) || []).length, 3);
  assert.doesNotMatch(html, /Library server address/);
  assert.doesNotMatch(html, /LAN address for the library scan|Leave blank to use the app URL/); // no helper under the field
  // Credential helper is one concise line, no repeated warning.
  assert.equal((html.match(/\(for library size\)/g) || []).length, 3);
  assert.equal((html.match(/Leave blank to keep the saved/g) || []).length, 3);
  assert.doesNotMatch(html, /Stored on the server only|never shown again/);
});

test('library stats sum sizes, format totals, and never leak credentials', async () => {
  const { formatLibrarySize, libraryStatsLabel, libraryStatsMemberLabel } = await import('../src/memberApps.ts');
  const { adminMemberAppLibrary, parseMemberAppLibrary, publicLibraryStats } = await import('../server/memberApps.ts');
  const { fetchLibraryStats, libraryStatsStale, refreshLibraryStats, sumMediaBrowserItems, sumPlexItems, testLibraryConnection } =
    await import('../server/libraryStats.ts');

  assert.deepEqual(
    sumMediaBrowserItems([
      { MediaSources: [{ Size: 100 }, { Size: 50 }] },
      { MediaSources: [{ Size: '25' }] },
      {},
    ]),
    { totalBytes: 175, itemCount: 3 },
  );
  assert.deepEqual(
    sumPlexItems([
      { Media: [{ Part: [{ size: 200 }, { size: 30 }] }, { Part: [{ size: 7 }] }] },
      {},
    ]),
    { totalBytes: 237, itemCount: 2 },
  );
  assert.equal(formatLibrarySize(12.4e12), '12.4 TB');
  assert.equal(formatLibrarySize(850e9), '850 GB');
  assert.equal(formatLibrarySize(0), '0 GB');
  assert.equal(
    libraryStatsLabel({ totalBytes: 12.4e12, itemCount: 3210, fetchedAt: '2026-12-16T00:00:00Z' }),
    '12.4 TB · 3,210 titles',
  );
  // Member-facing label says only Library, titles, and size — never the
  // app the scan came from; estimated keeps the ≈ on the size.
  assert.equal(
    libraryStatsMemberLabel({ totalBytes: 12.4e12, itemCount: 3210, fetchedAt: '2026-12-16T00:00:00Z' }),
    'Library · 3,210 titles · 12.4 TB',
  );
  assert.equal(
    libraryStatsMemberLabel({ totalBytes: 850e9, itemCount: 1, estimated: true, fetchedAt: '2026-12-16T00:00:00Z' }),
    'Library · 1 title · ≈ 850 GB',
  );
  assert.equal(libraryStatsMemberLabel(null), '');
  const landingSource = readFileSync(new URL('../src/components/SalesLanding.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(landingSource, /winningLibrary\.name|AppBrandIcon/);
  // Homepage library stat lives in the bottom banner under checkout,
  // not in the hero.
  assert.doesNotMatch(landingSource, /poster-library/);
  assert.ok(landingSource.indexOf('library-banner') > landingSource.indexOf('Continue to checkout'));
  assert.match(landingSource, /library-banner-label">Library</);
  // Banner design: eyebrow heading with icon chip, hero stats, size unit
  // set separately from the number.
  assert.match(landingSource, /library-banner-eyebrow/);
  assert.match(landingSource, /<LibraryBig /);
  assert.match(landingSource, /library-banner-unit/);
  // Banner sits directly on the page background: transparent, no card fill.
  const landingCss = readFileSync(new URL('../src/index.css', import.meta.url), 'utf8');
  assert.match(landingCss, /\.library-banner \{[^}]*background:transparent/);
  // Bottom section order: plans, centred checkout panel (email + button),
  // already-paid link, then the library banner.
  assert.ok(landingSource.indexOf('checkout-panel') > landingSource.indexOf('<PlanPicker'));
  assert.ok(landingSource.indexOf('booking-alt') > landingSource.indexOf('Continue to checkout'));
  assert.ok(landingSource.indexOf('library-banner') > landingSource.indexOf('booking-alt'));

  // Credential is write-only: blank keeps it, clear removes it, and no
  // payload (admin or public) ever contains it or the server address.
  const saved = parseMemberAppLibrary({
    jellyfin: { serverUrl: 'http://jellyfin.lan:8096', credential: 'secret-key' },
  });
  const kept = parseMemberAppLibrary({ jellyfin: { serverUrl: 'http://jellyfin.lan:8096', credential: '' } }, saved);
  assert.equal(kept.jellyfin.credential, 'secret-key');
  const cleared = parseMemberAppLibrary({ jellyfin: { clearCredential: true } }, kept);
  assert.equal(cleared.jellyfin.credential, '');
  assert.throws(
    () => parseMemberAppLibrary({ plex: { serverUrl: 'javascript:alert(1)' } }),
    /HTTP or HTTPS/,
  );
  assert.throws(() => parseMemberAppLibrary({ unknown: {} }), /Unknown/);
  // Auto-refresh interval persists; absent defaults to monthly in admin.
  const weekly = parseMemberAppLibrary({ refreshInterval: 'weekly' }, saved);
  assert.equal(weekly.refreshInterval, 'weekly');
  assert.equal(weekly.jellyfin.credential, 'secret-key');
  assert.equal(parseMemberAppLibrary({}, weekly).refreshInterval, 'weekly');
  assert.throws(() => parseMemberAppLibrary({ refreshInterval: 'hourly' }), /how often/);
  assert.equal(adminMemberAppLibrary(saved).refreshInterval, 'monthly');
  assert.equal(adminMemberAppLibrary(weekly).refreshInterval, 'weekly');
  assert.equal(adminMemberAppLibrary({ refreshInterval: 'bogus' }).refreshInterval, 'monthly');
  assert.ok(!JSON.stringify(publicLibraryStats(parseMemberApps({ jellyfin: { enabled: true, url: 'https://jellyfin.example.org' } }), weekly)).includes('weekly'));
  // Scan priority persists, defaults to Emby/Jellyfin/Plex, fills gaps.
  assert.deepEqual(adminMemberAppLibrary(saved).scanPriority, ['emby', 'jellyfin', 'plex']);
  const prioritized = parseMemberAppLibrary({ scanPriority: ['jellyfin', 'plex', 'emby'] }, weekly);
  assert.deepEqual(prioritized.scanPriority, ['jellyfin', 'plex', 'emby']);
  assert.deepEqual(parseMemberAppLibrary({}, prioritized).scanPriority, ['jellyfin', 'plex', 'emby']);
  assert.deepEqual(adminMemberAppLibrary(prioritized).scanPriority, ['jellyfin', 'plex', 'emby']);
  assert.deepEqual(parseMemberAppLibrary({ scanPriority: ['plex'] }).scanPriority, ['plex', 'emby', 'jellyfin']);
  assert.throws(() => parseMemberAppLibrary({ scanPriority: ['bogus'] }), /scan priority/);
  assert.throws(() => parseMemberAppLibrary({ scanPriority: 'jellyfin' }), /scan priority/);

  const withStats = {
    jellyfin: {
      serverUrl: 'http://jellyfin.lan:8096',
      credential: 'secret-key',
      stats: {
        totalBytes: 12.4e12, itemCount: 3210, fetchedAt: '2026-12-16T00:00:00Z',
        libraries: [{ name: 'Movies', totalBytes: 12.4e12, itemCount: 3210 }],
        error: 'scan hiccup',
      },
    },
  };
  const admin = adminMemberAppLibrary(withStats);
  assert.equal(admin.jellyfin.hasCredential, true);
  assert.equal(admin.jellyfin.serverUrl, 'http://jellyfin.lan:8096');
  assert.ok(!JSON.stringify(admin).includes('secret-key'));

  const config = parseMemberApps({ jellyfin: { enabled: true, url: 'https://jellyfin.example.org' } });
  const visible = publicMemberApps(config, withStats);
  assert.equal(visible.jellyfin.stats.totalBytes, 12.4e12);
  assert.equal(visible.jellyfin.stats.libraries, undefined);
  assert.equal(visible.jellyfin.stats.error, undefined);
  assert.ok(!JSON.stringify(visible).includes('secret-key'));
  assert.ok(!JSON.stringify(visible).includes('jellyfin.lan'));
  const homepage = publicLibraryStats(config, withStats);
  assert.deepEqual(homepage, [{ id: 'jellyfin', name: 'Jellyfin', totalBytes: 12.4e12, itemCount: 3210 }]);
  assert.deepEqual(publicLibraryStats(parseMemberApps({ jellyfin: { enabled: false } }, config), withStats), []);
  // No completed sync (no fetchedAt): nothing public, no placeholder data.
  const unsynced = { jellyfin: { ...withStats.jellyfin, stats: { totalBytes: 12.4e12, itemCount: 3210, fetchedAt: '' } } };
  assert.deepEqual(publicLibraryStats(config, unsynced), []);
  assert.equal(publicMemberApps(config, unsynced).jellyfin.stats, null);

  // Fetchers paginate and send the credential as a header, never in the URL.
  const calls = [];
  const jellyfinFetch = async (url, options) => {
    calls.push({ url: String(url), headers: options.headers });
    const start = Number(new URL(url).searchParams.get('StartIndex'));
    const items = start === 0
      ? Array.from({ length: 500 }, () => ({ MediaSources: [{ Size: 10 }] }))
      : [{ MediaSources: [{ Size: 5 }] }];
    return { ok: true, status: 200, json: async () => ({ Items: items, TotalRecordCount: 501 }) };
  };
  const jellyfinStats = await fetchLibraryStats('jellyfin', 'http://jellyfin.lan:8096/', 'secret-key', jellyfinFetch);
  assert.equal(jellyfinStats.totalBytes, 5005);
  assert.equal(jellyfinStats.itemCount, 501);
  assert.equal(calls.length, 2);
  assert.ok(calls.every(call => !call.url.includes('secret-key')));
  assert.equal(calls[0].headers['X-Emby-Token'], 'secret-key');

  const plexFetch = async (url) => {
    const path = new URL(url).pathname;
    if (path === '/library/sections')
      return { ok: true, status: 200, json: async () => ({ MediaContainer: { Directory: [{ key: '1', title: 'Movies' }] } }) };
    return { ok: true, status: 200, json: async () => ({ MediaContainer: { Metadata: [{ Media: [{ Part: [{ size: 42 }] }] }] } }) };
  };
  const plexStats = await fetchLibraryStats('plex', 'http://plex.lan:32400', 'plex-token', plexFetch);
  assert.equal(plexStats.totalBytes, 42);
  assert.deepEqual(plexStats.libraries, [{ name: 'Movies', totalBytes: 42, itemCount: 1 }]);

  // Cache: fresh stats are skipped without force; failures keep last totals.
  const now = Date.parse('2026-12-16T12:00:00Z');
  const statsAt = fetchedAt => ({ totalBytes: 1, itemCount: 1, fetchedAt });
  // Default is monthly (~30 days).
  assert.equal(libraryStatsStale(statsAt('2026-12-16T00:00:00Z'), now), false);
  assert.equal(libraryStatsStale(statsAt('2026-12-14T00:00:00Z'), now), false);
  assert.equal(libraryStatsStale(statsAt('2026-11-10T00:00:00Z'), now), true);
  assert.equal(libraryStatsStale(null, now), true);
  // Daily / weekly thresholds.
  assert.equal(libraryStatsStale(statsAt('2026-12-16T00:00:00Z'), now, 'daily'), false);
  assert.equal(libraryStatsStale(statsAt('2026-12-14T00:00:00Z'), now, 'daily'), true);
  assert.equal(libraryStatsStale(statsAt('2026-12-12T00:00:00Z'), now, 'weekly'), false);
  assert.equal(libraryStatsStale(statsAt('2026-12-08T00:00:00Z'), now, 'weekly'), true);
  // Never: auto-refresh never fires, even with no stats.
  assert.equal(libraryStatsStale(null, now, 'never'), false);
  assert.equal(libraryStatsStale(statsAt('2020-01-01T00:00:00Z'), now, 'never'), false);
  // Failed scans back off a week under monthly, the interval otherwise.
  const failedAt = errorAt => ({ totalBytes: 1, itemCount: 1, fetchedAt: '2026-11-01T00:00:00Z', error: 'x', errorAt });
  assert.equal(libraryStatsStale(failedAt('2026-12-15T00:00:00Z'), now), false);
  assert.equal(libraryStatsStale(failedAt('2026-12-01T00:00:00Z'), now), true);
  assert.equal(libraryStatsStale(failedAt('2026-12-14T00:00:00Z'), now, 'daily'), true);
  let fetches = 0;
  const countingFetch = async (...args) => { fetches += 1; return jellyfinFetch(...args); };
  const fresh = { jellyfin: { ...withStats.jellyfin, stats: { totalBytes: 9, itemCount: 1, fetchedAt: '2026-12-16T00:00:00Z' } } };
  const skipped = await refreshLibraryStats(fresh, config, { fetchFn: countingFetch, now });
  assert.deepEqual(skipped.summary.skipped, ['emby', 'jellyfin', 'plex']);
  assert.equal(fetches, 0);
  const forced = await refreshLibraryStats(fresh, config, { force: true, only: 'jellyfin', fetchFn: countingFetch, now });
  assert.deepEqual(forced.summary.refreshed, ['jellyfin']);
  // Never skips even stale stats automatically; force still scans.
  const neverStale = { ...fresh, refreshInterval: 'never', jellyfin: { ...fresh.jellyfin, stats: { totalBytes: 9, itemCount: 1, fetchedAt: '2020-01-01T00:00:00Z' } } };
  const fetchesBefore = fetches;
  const neverSkipped = await refreshLibraryStats(neverStale, config, { fetchFn: countingFetch, now });
  assert.deepEqual(neverSkipped.summary.skipped, ['emby', 'jellyfin', 'plex']);
  assert.equal(fetches, fetchesBefore);
  const neverForced = await refreshLibraryStats(neverStale, config, { force: true, only: 'jellyfin', fetchFn: countingFetch, now });
  assert.deepEqual(neverForced.summary.refreshed, ['jellyfin']);
  assert.equal(neverForced.settings.refreshInterval, 'never');
  // Monthly default: two-day-old stats are not rescanned automatically.
  const twoDaysOld = { jellyfin: { ...fresh.jellyfin, stats: { totalBytes: 9, itemCount: 1, fetchedAt: '2026-12-14T00:00:00Z' } } };
  const monthlySkipped = await refreshLibraryStats(twoDaysOld, config, { fetchFn: countingFetch, now });
  assert.deepEqual(monthlySkipped.summary.skipped, ['emby', 'jellyfin', 'plex']);
  const failingFetch = async () => ({ ok: false, status: 401, json: async () => ({}) });
  const failed = await refreshLibraryStats(fresh, config, { force: true, only: 'jellyfin', fetchFn: failingFetch, now });
  assert.equal(failed.settings.jellyfin.stats.totalBytes, 9, 'last good totals survive a failed scan');
  assert.match(failed.settings.jellyfin.stats.error, /rejected the credential/);
  assert.ok(!JSON.stringify(failed.summary).includes('secret-key'));

  // Scan priority: only the primary is scanned when it answers.
  const bothApps = parseMemberApps({
    jellyfin: { enabled: true, url: 'https://jellyfin.example.org' },
    plex: { enabled: true, url: 'https://plex.example.org' },
    discordInviteUrl: 'https://discord.gg/example',
  });
  const bothConfigured = {
    scanPriority: ['jellyfin', 'plex', 'emby'],
    jellyfin: { serverUrl: '', credential: 'jf-key' },
    plex: { serverUrl: 'http://plex.lan:32400', credential: 'plex-token' },
  };
  const scannedUrls = [];
  const bothFetch = async (url) => {
    scannedUrls.push(String(url));
    if (String(url).includes('plex.lan')) return plexFetch(url);
    return { ok: true, status: 200, json: async () => ({ Items: [{ MediaSources: [{ Size: 100 }] }], TotalRecordCount: 1 }) };
  };
  const primaryWins = await refreshLibraryStats(bothConfigured, bothApps, { force: true, fetchFn: bothFetch, now });
  assert.deepEqual(primaryWins.summary.refreshed, ['jellyfin']);
  assert.equal(primaryWins.summary.source, 'jellyfin');
  assert.equal(primaryWins.settings.statsSource, 'jellyfin');
  assert.ok(!scannedUrls.some(url => url.includes('plex.lan')), 'fallback not scanned when primary answers');
  // Primary unavailable: fall through to the next source, which wins.
  const primaryDown = async (url) => String(url).includes('plex.lan')
    ? plexFetch(url)
    : { ok: false, status: 503, json: async () => ({}) };
  const fallbackWins = await refreshLibraryStats(
    { ...bothConfigured, statsSource: 'jellyfin' }, bothApps, { force: true, fetchFn: primaryDown, now });
  assert.deepEqual(fallbackWins.summary.failed.map(entry => entry.id), ['jellyfin']);
  assert.deepEqual(fallbackWins.summary.refreshed, ['plex']);
  assert.equal(fallbackWins.summary.source, 'plex');
  assert.equal(fallbackWins.settings.statsSource, 'plex');
  // Display follows the winning source, labelled, never summed.
  assert.deepEqual(publicLibraryStats(bothApps, fallbackWins.settings),
    [{ id: 'plex', name: 'Plex', totalBytes: 42, itemCount: 1 }]);
  const portal = publicMemberApps(bothApps, fallbackWins.settings);
  assert.equal(portal.plex.stats.totalBytes, 42);
  assert.equal(portal.jellyfin.stats, null);
  // Everything down: last good totals and displayed source stay.
  const allDown = await refreshLibraryStats(fallbackWins.settings, bothApps, { force: true, fetchFn: failingFetch, now });
  assert.equal(allDown.summary.source, null);
  assert.equal(allDown.settings.statsSource, 'plex');
  assert.equal(allDown.settings.plex.stats.totalBytes, 42);
  assert.deepEqual(publicLibraryStats(bothApps, allDown.settings),
    [{ id: 'plex', name: 'Plex', totalBytes: 42, itemCount: 1 }]);
  // Plex via app.plex.tv with no internal address: clear admin error,
  // and the cycle falls through to the next source.
  const plexTv = {
    scanPriority: ['plex', 'jellyfin', 'emby'],
    plex: { serverUrl: '', credential: 'plex-token' },
    jellyfin: { serverUrl: '', credential: 'jf-key' },
  };
  const plexTvApps = parseMemberApps({
    jellyfin: { enabled: true, url: 'https://jellyfin.example.org' },
    plex: { enabled: true, url: 'https://app.plex.tv/desktop/' },
    discordInviteUrl: 'https://discord.gg/example',
  });
  const plexTvResult = await refreshLibraryStats(plexTv, plexTvApps, { force: true, fetchFn: bothFetch, now });
  assert.match(plexTvResult.summary.failed[0].error, /internal server address/);
  assert.match(plexTvResult.settings.plex.stats.error, /app\.plex\.tv cannot be scanned/);
  assert.deepEqual(plexTvResult.summary.refreshed, ['jellyfin']);

  // Test connection: one authenticated ping, name/version only, no scan.
  const pingCalls = [];
  const pingFetch = async (url, options) => {
    pingCalls.push({ url: String(url), headers: options.headers });
    if (String(url).includes('plex.lan'))
      return { ok: true, status: 200, json: async () => ({ MediaContainer: { friendlyName: 'My Plex Server', version: '1.41.0', machineIdentifier: 'abc' } }) };
    return { ok: true, status: 200, json: async () => ({ ServerName: 'Jellyfin', Version: '10.9.0' }) };
  };
  assert.deepEqual(
    await testLibraryConnection('jellyfin', 'http://jellyfin.lan:8096/', 'secret-key', pingFetch),
    { ok: true, serverName: 'Jellyfin', version: '10.9.0' },
  );
  assert.equal(new URL(pingCalls[0].url).pathname, '/System/Info');
  assert.equal(pingCalls[0].headers['X-Emby-Token'], 'secret-key');
  assert.ok(!pingCalls[0].url.includes('secret-key'));
  assert.deepEqual(
    await testLibraryConnection('plex', 'http://plex.lan:32400', 'plex-token', pingFetch),
    { ok: true, serverName: 'My Plex Server', version: '1.41.0' },
  );
  assert.equal(new URL(pingCalls[1].url).pathname, '/identity');
  assert.equal(pingCalls[1].headers['X-Plex-Token'], 'plex-token');
  assert.ok(!JSON.stringify(pingCalls).includes('/Items'), 'test must not scan the library');
  await assert.rejects(
    testLibraryConnection('emby', 'http://emby.lan:8096', 'bad-key', failingFetch),
    /rejected the credential/,
  );
  await assert.rejects(
    testLibraryConnection('plex', 'https://app.plex.tv/desktop/', 'plex-token', pingFetch),
    /internal server address/,
  );
  await assert.rejects(
    testLibraryConnection('jellyfin', 'http://jellyfin.lan:8096', 'secret-key',
      async () => ({ ok: true, status: 200, json: async () => ({ hello: 'world' }) })),
    /did not return library data/,
  );
});

test('library scan runs as a single-flight background task with persisted status', async () => {
  const { clearStaleLibraryScanStatus, currentLibraryScanStatus, libraryScanDue, startLibraryStatsScan } =
    await import('../server/libraryStats.ts');
  const apps = normalizeMemberApps({
    jellyfin: { enabled: true, url: 'https://jellyfin.example.org' },
    emby: { enabled: true, url: 'https://emby.example.org' },
  });
  let library = {
    scanPriority: ['jellyfin', 'emby', 'plex'],
    jellyfin: { serverUrl: 'http://jellyfin.lan:8096', credential: 'secret-key', stats: null },
    emby: { serverUrl: 'http://emby.lan:8096', credential: 'emby-key', stats: null },
  };
  const deps = (fetchFn) => ({
    getSettings: () => ({ memberAppLibrary: library, memberApps: apps }),
    saveLibrary: (next) => { library = next; },
    force: true, trigger: 'manual', fetchFn,
  });
  // A scan that only finishes when released proves start returns first
  // and a second request joins instead of scanning again.
  let release;
  let calls = 0;
  const slowFetch = async () => {
    calls += 1;
    await new Promise((resolve) => { release = resolve; });
    return { ok: true, status: 200, json: async () => ({ Items: [{ MediaSources: [{ Size: 500 }] }], TotalRecordCount: 1 }) };
  };
  const first = startLibraryStatsScan(deps(slowFetch));
  assert.equal(first.started, true);
  assert.equal(first.alreadyRunning, false);
  assert.equal(first.status.running, true);
  assert.equal(first.status.state, 'running');
  assert.ok(first.status.startedAt);
  assert.equal(library.scanStatus.running, true, 'running status is persisted');
  assert.equal(currentLibraryScanStatus(library).running, true);
  const second = startLibraryStatsScan({ ...deps(slowFetch), only: 'emby' });
  assert.equal(second.started, false);
  assert.equal(second.alreadyRunning, true);
  assert.equal(second.done, first.done);
  release();
  const done = await first.done;
  assert.equal(calls, 1, 'single-flight: one scan, priority winner only');
  assert.equal(done.status.state, 'succeeded');
  assert.equal(done.status.running, false);
  assert.equal(done.status.source, 'jellyfin');
  assert.ok(done.status.finishedAt >= done.status.startedAt);
  assert.equal(library.scanStatus.state, 'succeeded');
  assert.equal(library.jellyfin.stats.totalBytes, 500);
  assert.equal(library.statsSource, 'jellyfin');
  // Fresh totals mean the periodic check has nothing to do.
  assert.equal(libraryScanDue(library, apps), false);
  // Failure lands in the persisted status with its error.
  const failing = startLibraryStatsScan(deps(async () => ({ ok: false, status: 401, json: async () => ({}) })));
  const failed = await failing.done;
  assert.equal(failed.status.state, 'failed');
  assert.match(failed.status.error, /rejected the credential/);
  assert.equal(library.scanStatus.state, 'failed');
  assert.equal(library.jellyfin.stats.totalBytes, 500, 'last good totals stay');
  // A running flag with no live scan (server restart) reads as
  // interrupted and clears to a persisted failed status.
  const stale = { ...library, scanStatus: { ...library.scanStatus, state: 'running', running: true, finishedAt: null } };
  assert.equal(currentLibraryScanStatus(stale).running, false);
  assert.match(currentLibraryScanStatus(stale).error, /interrupted by a server restart/);
  const cleared = clearStaleLibraryScanStatus(stale);
  assert.equal(cleared.scanStatus.running, false);
  assert.equal(cleared.scanStatus.state, 'failed');
  assert.ok(cleared.scanStatus.finishedAt);
  assert.equal(clearStaleLibraryScanStatus(cleared), null);
});

test('library scan toast floats at admin level with progress, result, and cancel', async () => {
  const { LibraryScanToast, scanToastVisible, scanToastKey } =
    await tsImport('../src/components/LibraryScanToast.tsx', import.meta.url);
  const base = {
    running: true, startedAt: new Date(Date.now() - 65_000).toISOString(), finishedAt: null,
    source: 'jellyfin', only: 'jellyfin', trigger: 'manual', error: null, summary: null,
  };
  const library = {
    refreshInterval: 'monthly', scanPriority: ['jellyfin', 'emby', 'plex'],
    jellyfin: { serverUrl: '', hasCredential: true, stats: { totalBytes: 12.4e12, itemCount: 3210, fetchedAt: new Date().toISOString() } },
    emby: { serverUrl: '', hasCredential: false, stats: null },
    plex: { serverUrl: '', hasCredential: false, stats: null },
  };
  const render = (status) => renderToStaticMarkup(React.createElement(LibraryScanToast, { initialStatus: status, initialLibrary: library }));
  const running = render({ ...base, state: 'running' });
  assert.match(running, /library-scan-toast/);
  // Spinner glyph sits inside a static chip wrapper, so the rotation
  // animation never spins the chip border/background with it.
  assert.match(running, /library-scan-toast-icon"><svg[^>]*library-scan-spinner/);
  const scanToastCss = readFileSync(new URL('../src/components/member-apps.css', import.meta.url), 'utf8');
  assert.match(scanToastCss, /\.library-scan-toast-icon \{[^}]*border:[^}]*background:/);
  assert.doesNotMatch(scanToastCss, /\.library-scan-toast-head > svg/);
  assert.match(scanToastCss, /\.library-scan-spinner \{ animation: library-scan-spin/);
  assert.match(running, /Scanning library…/);
  assert.match(running, /Jellyfin library · 1m 0[45]s elapsed/);
  assert.match(running, />Cancel scan</);
  assert.match(running, /aria-label="Minimize library scan status"/);
  assert.match(running, /aria-label="Dismiss library scan status"/);
  const succeeded = render({ ...base, state: 'succeeded', running: false, finishedAt: new Date().toISOString() });
  assert.match(succeeded, /Library scan complete/);
  assert.match(succeeded, /Jellyfin library · 12\.4 TB · 3,210 titles/);
  assert.doesNotMatch(succeeded, /Cancel scan/);
  const failed = render({ ...base, state: 'failed', running: false, finishedAt: new Date().toISOString(), error: 'Could not reach the Jellyfin server.' });
  assert.match(failed, /Library scan failed/);
  assert.match(failed, /Could not reach the Jellyfin server\./);
  const cancelled = render({ ...base, state: 'cancelled', running: false, finishedAt: new Date().toISOString() });
  assert.match(cancelled, /Library scan cancelled/);
  assert.match(cancelled, /Saved library stats were kept\./);
  assert.equal(render(null), '');
  // Visibility: running always, fresh results on return, stale ones not,
  // dismissed ones never.
  const now = Date.now();
  const done = { ...base, state: 'succeeded', running: false, finishedAt: new Date(now - 30_000).toISOString() };
  assert.equal(scanToastVisible({ ...base, state: 'running' }, now, '', false), true);
  assert.equal(scanToastVisible(done, now, '', false), true);
  assert.equal(scanToastVisible({ ...done, finishedAt: new Date(now - 10 * 60_000).toISOString() }, now, '', false), false);
  assert.equal(scanToastVisible({ ...done, finishedAt: new Date(now - 10 * 60_000).toISOString() }, now, '', true), true);
  assert.equal(scanToastVisible(done, now, scanToastKey(done), true), false);
  const oldFailure = { ...base, state: 'failed', running: false, finishedAt: new Date(now - 60 * 60_000).toISOString(), error: 'x' };
  assert.equal(scanToastVisible(oldFailure, now, '', false), false);
  // Professional, restrained look: solid surface above the footer, no
  // gradient/glow/glass blur in the toast block.
  const css = readFileSync(new URL('../src/components/member-apps.css', import.meta.url), 'utf8');
  const toastCss = css.slice(css.indexOf('/* ---- Floating library scan toast'), css.indexOf('/* Member Apps: cards flush'));
  assert.match(toastCss, /bottom: calc\(76px/);
  assert.match(toastCss, /background: var\(--admin-surface/);
  assert.doesNotMatch(toastCss, /linear-gradient|backdrop-filter|box-shadow:[^;]*0 0 \d+px/);
});

test('cancelling a library scan aborts fetches and keeps last-good stats', async () => {
  const { cancelLibraryStatsScan, startLibraryStatsScan } =
    await import('../server/libraryStats.ts');
  const apps = normalizeMemberApps({ jellyfin: { enabled: true, url: 'https://jellyfin.example.org' } });
  const lastGood = { totalBytes: 999, itemCount: 7, fetchedAt: '2026-12-01T00:00:00.000Z' };
  let library = {
    scanPriority: ['jellyfin', 'emby', 'plex'],
    jellyfin: { serverUrl: 'http://jellyfin.lan:8096', credential: 'secret-key', stats: lastGood },
  };
  const deps = (fetchFn) => ({
    getSettings: () => ({ memberAppLibrary: library, memberApps: apps }),
    saveLibrary: (next) => { library = next; },
    force: true, only: 'jellyfin', trigger: 'manual', fetchFn,
  });
  assert.equal(cancelLibraryStatsScan().cancelled, false, 'nothing to cancel when idle');
  // A fetch that only settles when its signal aborts, like real fetch.
  const hangingFetch = (_url, options) => new Promise((_resolve, reject) => {
    options.signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
  });
  const scan = startLibraryStatsScan(deps(hangingFetch));
  assert.equal(scan.status.running, true);
  assert.equal(cancelLibraryStatsScan().cancelled, true);
  const done = await scan.done;
  assert.equal(done.status.state, 'cancelled');
  assert.equal(done.status.running, false);
  assert.equal(done.status.error, null);
  assert.equal(library.scanStatus.state, 'cancelled');
  assert.deepEqual(library.jellyfin.stats, lastGood, 'no partial stats saved');
  // Single-flight cleared: a new scan starts immediately.
  const again = startLibraryStatsScan(deps(async () => ({
    ok: true, status: 200,
    json: async () => ({ Items: [{ MediaSources: [{ Size: 500 }] }], TotalRecordCount: 1 }),
  })));
  assert.equal(again.started, true);
  assert.equal(again.alreadyRunning, false);
  assert.equal((await again.done).status.state, 'succeeded');
  assert.equal(library.jellyfin.stats.totalBytes, 500);
});

test('library scans have no maximum size and paginate until done', async () => {
  const { fetchLibraryStats } = await import('../server/libraryStats.ts');
  const source = readFileSync(new URL('../server/libraryStats.ts', import.meta.url), 'utf8');
  assert.ok(!source.includes('too large to scan'), 'no too-large failure');
  assert.ok(!/MAX_PAGES|MAX_LIBRARIES/.test(source), 'no page or library caps');
  // 201 full pages of 500 = 100,500 items, past the old 100k hard stop.
  const fullPage = Array.from({ length: 500 }, () => ({ MediaSources: [{ Size: 2 }] }));
  let embyPages = 0;
  const embyStats = await fetchLibraryStats('emby', 'http://emby.lan:8096', 'key', async () => {
    embyPages += 1;
    return {
      ok: true, status: 200,
      json: async () => embyPages <= 201
        ? { Items: fullPage, TotalRecordCount: 100_501 }
        : { Items: [{ MediaSources: [{ Size: 2 }] }], TotalRecordCount: 100_501 },
    };
  }, undefined, 'exact');
  assert.equal(embyStats.itemCount, 100_501);
  assert.equal(embyStats.totalBytes, 201_002);
  // Plex: more than the old 50-library cap, each library scanned.
  const sections = Array.from({ length: 60 }, (_, i) => ({ key: String(i + 1), title: 'Lib ' + (i + 1) }));
  const plexStats = await fetchLibraryStats('plex', 'http://plex.lan:32400', 'token', async (url) => ({
    ok: true, status: 200,
    json: async () => String(url).endsWith('/library/sections')
      ? { MediaContainer: { Directory: sections } }
      : { MediaContainer: { Metadata: [{ Media: [{ Part: [{ size: 3 }] }] }], totalSize: 1 } },
  }), undefined, 'exact');
  assert.equal(plexStats.libraries.length, 60);
  assert.equal(plexStats.itemCount, 60);
  assert.equal(plexStats.totalBytes, 180);
});

test('library scan estimate samples across the library and is the default', async () => {
  const { libraryStatsLabel } = await import('../src/memberApps.ts');
  const { adminMemberAppLibrary, parseMemberAppLibrary, publicLibraryStats } = await import('../server/memberApps.ts');
  const { fetchLibraryStats, refreshLibraryStats, sampleChunks } = await import('../server/libraryStats.ts');

  // Sample windows spread across the library, never overlapping.
  assert.deepEqual(sampleChunks(0), []);
  assert.deepEqual(sampleChunks(500), [{ start: 0, size: 500 }]);
  assert.deepEqual(sampleChunks(10_000), [
    { start: 0, size: 200 }, { start: 2000, size: 200 }, { start: 4000, size: 200 },
    { start: 6000, size: 200 }, { start: 8000, size: 200 },
  ]);
  const tight = sampleChunks(1100);
  assert.ok(tight.every((chunk, index) => chunk.start + chunk.size <= 1100
    && (index === 0 || chunk.start >= tight[index - 1].start + tight[index - 1].size)));

  // Scan mode persists; absent or bogus defaults to estimate.
  assert.equal(adminMemberAppLibrary({}).scanMode, 'estimate');
  assert.equal(adminMemberAppLibrary({ scanMode: 'bogus' }).scanMode, 'estimate');
  const exact = parseMemberAppLibrary({ scanMode: 'exact' });
  assert.equal(exact.scanMode, 'exact');
  assert.equal(parseMemberAppLibrary({}, exact).scanMode, 'exact');
  assert.throws(() => parseMemberAppLibrary({ scanMode: 'quick' }), /how library stats are scanned/);

  // Emby/Jellyfin estimate: five chunks across 10,000 items, not just
  // the first page (later chunks are bigger, so the average proves it).
  const starts = [];
  const estimateFetch = async (url) => {
    const params = new URL(url).searchParams;
    const start = Number(params.get('StartIndex'));
    const limit = Number(params.get('Limit'));
    starts.push(start);
    const size = start === 0 ? 1000 : 2000;
    return {
      ok: true, status: 200,
      json: async () => ({
        Items: Array.from({ length: limit }, () => ({ MediaSources: [{ Size: size }] })),
        TotalRecordCount: 10_000,
      }),
    };
  };
  const estimated = await fetchLibraryStats('emby', 'http://emby.lan:8096', 'key', estimateFetch);
  assert.deepEqual(starts, [0, 2000, 4000, 6000, 8000]);
  assert.equal(estimated.estimated, true);
  assert.equal(estimated.sampleSize, 1000);
  assert.equal(estimated.itemCount, 10_000);
  assert.equal(estimated.totalBytes, 18_000_000);
  assert.match(libraryStatsLabel(estimated), /^≈ /);

  // Unsized items are excluded from the average, not counted as zero.
  const mixedFetch = async (url) => {
    const limit = Number(new URL(url).searchParams.get('Limit'));
    return {
      ok: true, status: 200,
      json: async () => ({
        Items: Array.from({ length: limit }, (_, index) =>
          index % 2 ? {} : { MediaSources: [{ Size: 100 }] }),
        TotalRecordCount: 4000,
      }),
    };
  };
  const mixed = await fetchLibraryStats('jellyfin', 'http://jellyfin.lan:8096', 'key', mixedFetch);
  assert.equal(mixed.sampleSize, 500);
  assert.equal(mixed.totalBytes, 400_000);

  // Small library: estimate mode is exact, with no estimated flag.
  const smallFetch = async () => ({
    ok: true, status: 200,
    json: async () => ({
      Items: Array.from({ length: 50 }, () => ({ MediaSources: [{ Size: 500 }] })),
      TotalRecordCount: 50,
    }),
  });
  const small = await fetchLibraryStats('emby', 'http://emby.lan:8096', 'key', smallFetch);
  assert.equal(small.estimated, undefined);
  assert.equal(small.totalBytes, 25_000);
  assert.equal(small.itemCount, 50);

  // No sized items in the sample: the source fails so priority
  // fallback can try the next one.
  const unsizedFetch = async (url) => {
    const limit = Number(new URL(url).searchParams.get('Limit'));
    return {
      ok: true, status: 200,
      json: async () => ({ Items: Array.from({ length: limit }, () => ({})), TotalRecordCount: 5000 }),
    };
  };
  await assert.rejects(
    fetchLibraryStats('emby', 'http://emby.lan:8096', 'key', unsizedFetch),
    /no sized library items to estimate from/,
  );

  // Plex estimate: budget shared across libraries by size, sampled
  // evenly within each, per-library estimates sum to the total.
  const plexEstimateFetch = async (url) => {
    const parsed = new URL(url);
    if (parsed.pathname === '/library/sections')
      return {
        ok: true, status: 200,
        json: async () => ({ MediaContainer: { Directory: [
          { key: '1', title: 'Movies' }, { key: '2', title: 'Shows' },
        ] } }),
      };
    const movies = parsed.pathname.includes('/sections/1/');
    const size = Number(parsed.searchParams.get('X-Plex-Container-Size'));
    return {
      ok: true, status: 200,
      json: async () => ({ MediaContainer: {
        Metadata: Array.from({ length: size }, () => ({ Media: [{ Part: [{ size: movies ? 10 : 20 }] }] })),
        totalSize: movies ? 6000 : 4000,
      } }),
    };
  };
  const plexEstimated = await fetchLibraryStats('plex', 'http://plex.lan:32400', 'token', plexEstimateFetch);
  assert.equal(plexEstimated.estimated, true);
  assert.equal(plexEstimated.sampleSize, 1000);
  assert.equal(plexEstimated.itemCount, 10_000);
  assert.equal(plexEstimated.totalBytes, 140_000);
  assert.deepEqual(plexEstimated.libraries, [
    { name: 'Movies', totalBytes: 60_000, itemCount: 6000 },
    { name: 'Shows', totalBytes: 80_000, itemCount: 4000 },
  ]);

  // Refresh follows the saved mode: default estimate, exact on request,
  // and the homepage payload carries the estimated flag only when set.
  const config = parseMemberApps({ emby: { enabled: true, url: 'https://emby.example.org' } });
  const configured = { emby: { serverUrl: 'http://emby.lan:8096', credential: 'key' } };
  const refreshed = await refreshLibraryStats(configured, config, { force: true, fetchFn: estimateFetch });
  assert.equal(refreshed.settings.emby.stats.estimated, true);
  assert.deepEqual(publicLibraryStats(config, refreshed.settings),
    [{ id: 'emby', name: 'Emby', totalBytes: 18_000_000, itemCount: 10_000, estimated: true }]);
  const exactLimits = [];
  const exactFetch = async (url) => {
    exactLimits.push(Number(new URL(url).searchParams.get('Limit')));
    return smallFetch();
  };
  const exactRefreshed = await refreshLibraryStats(
    { ...configured, scanMode: 'exact' }, config, { force: true, fetchFn: exactFetch });
  assert.deepEqual(exactLimits, [500], 'exact mode pages at full size, no sample probe');
  assert.equal(exactRefreshed.settings.emby.stats.estimated, undefined);
});
