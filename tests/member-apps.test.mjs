import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { tsImport } from 'tsx/esm/api';
import { normalizeMemberApps } from '../src/memberApps.ts';
import { parseMemberApps, publicMemberApps } from '../server/memberApps.ts';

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
  assert.match(html, /aria-label="Open Emby"/);
  assert.match(html, /href="https:\/\/emby.example.org"/);
  assert.match(html, /Get invited on Discord/);
  assert.match(html, /href="https:\/\/discord.gg\/example"/);
  assert.match(html, /Open Plex/);
  assert.match(html, /alex/);
  assert.doesNotMatch(html, /Jellyfin|hidden.example.org/);
  const inactive = render(config, false);
  assert.match(inactive, /Activate your membership/);
  assert.doesNotMatch(inactive, /portal-app-open/);
  assert.equal(render(normalizeMemberApps()), '');
  assert.equal(render(null), '');
});

test('administration exposes one independent enable control for every app', async () => {
  const { MemberAppsSettings } = await tsImport('../src/components/MemberAppsSettings.tsx', import.meta.url);
  const config = parseMemberApps({ jellyfin: { enabled: true, url: 'https://jellyfin.example.org' } });
  const html = renderToStaticMarkup(React.createElement(MemberAppsSettings, { initial: config, onSaved: async () => {} }));
  assert.equal((html.match(/type="checkbox"/g) || []).length, 3);
  assert.match(html, /aria-label="Enable Emby"/);
  assert.match(html, /aria-label="Enable Jellyfin" checked=""/);
  assert.match(html, /aria-label="Enable Plex"/);
  assert.match(html, /Discord invite or support link/);
});
