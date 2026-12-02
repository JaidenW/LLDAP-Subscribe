import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import sharp from 'sharp';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { tsImport } from 'tsx/esm/api';
import { renderShareHead, shareImage, websiteUrl } from '../server/sharePreview.ts';
import { validateBranding } from '../server/branding.ts';

const template = readFileSync('index.html', 'utf8');
const dataUrl = bytes => 'data:image/png;base64,' + bytes.toString('base64');
const payload = html => JSON.parse(/<script id="discord:component-embed" type="application\/json">([\s\S]*?)<\/script>/.exec(html)[1]);

test('server-rendered rich previews expose branding, safe metadata, public images and a website button', async () => {
  const bytes = await sharp({create:{width:900,height:180,channels:4,background:'#ff8800'}}).png().toBuffer();
  const branding = {name:'Test & Friends', mode:'image', logo:dataUrl(bytes), favicon:dataUrl(bytes), embedTitle:'Membership <script> & access', embedDescription:'Join the community.\nFind your plan.'};
  const html = await renderShareHead(template, branding, 'https://members.example.test/account?ticket=private');
  assert.equal((html.match(/<title>/g) || []).length, 1);
  assert.equal((html.match(/name="description"/g) || []).length, 1);
  assert.match(html, /Membership &lt;script&gt; &amp; access/);
  assert.match(html, /property="og:type" content="rich"/);
  assert.match(html, /property="og:url" content="https:\/\/members.example.test\/"/);
  assert.match(html, /<link rel="icon" type="image\/png"/);
  assert.doesNotMatch(html, /private|data:image/);
  const embed = payload(html).component;
  assert.equal(embed.type, 17);
  const [section, gallery, row] = embed.components;
  assert.equal(section.accessory.type, 11);
  assert.match(section.accessory.media.url, /\/api\/branding\/share\/icon.png\?v=[a-f0-9]+$/);
  assert.equal(gallery.type, 12);
  assert.equal(gallery.items.length, 1);
  assert.match(gallery.items[0].media.url, /\/api\/branding\/share\/logo.png\?v=/);
  assert.deepEqual(row.components[0], {type:2,style:5,label:'Visit website',url:'https://members.example.test/'});
  const injected = await renderShareHead(template, {...branding, embedDescription:'</script><img src=x onerror=alert(1)>'}, 'https://example.test');
  assert.doesNotMatch(injected, /<img src=x/);
  assert.equal(payload(injected).component.type,17);
  assert.equal(validateBranding({embedTitle:'',embedDescription:''}), '');
  assert.notEqual(validateBranding({embedDescription:'x'.repeat(301)}), '');
});

test('share images preserve complete wide and tall logos, decode ICO, and invalidate when branding changes', async () => {
  for (const [width,height] of [[1200,120],[120,1200]]) {
    const pixels = Buffer.alloc(width*height*4, 255);
    // Distinct stripes on both far edges prove neither end was cropped away.
    for(let y=0;y<height;y++) for(let x=0;x<width;x++) {
      const i=(y*width+x)*4;
      pixels[i]=x<width/2 ? 255:0; pixels[i+1]=0; pixels[i+2]=x<width/2 ? 0:255;
    }
    const png=await sharp(pixels,{raw:{width,height,channels:4}}).png().toBuffer();
    const branding={mode:'image',logo:dataUrl(png)};
    const image=await shareImage(branding,'logo');
    assert.equal(image.width,480); assert.equal(image.height,160);
    const {data,info}=await sharp(image.bytes).raw().toBuffer({resolveWithObject:true});
    let red=0,blue=0;
    for(let i=0;i<data.length;i+=info.channels) if(data[i+3]>128) { if(data[i]>200&&data[i+2]<20)red++; if(data[i+2]>200&&data[i]<20)blue++; }
    assert.ok(red>0&&blue>0,'both far edges remain visible');
    assert.equal((await shareImage(branding,'logo')).version,image.version);
  }
  const png=await sharp({create:{width:32,height:32,channels:4,background:'#00ff00'}}).png().toBuffer();
  const header=Buffer.alloc(22);
  header.writeUInt16LE(1,2); header.writeUInt16LE(1,4); header[6]=32; header[7]=32;
  header.writeUInt16LE(1,10); header.writeUInt16LE(32,12); header.writeUInt32LE(png.length,14); header.writeUInt32LE(22,18);
  const ico=Buffer.concat([header,png]);
  const icon=await shareImage({favicon:'data:image/x-icon;base64,'+ico.toString('base64')},'icon');
  assert.equal((await sharp(icon.bytes).metadata()).width,64);
  const dib=Buffer.alloc(40+32*32*4+32*4);
  dib.writeUInt32LE(40,0);dib.writeInt32LE(32,4);dib.writeInt32LE(64,8);dib.writeUInt16LE(1,12);dib.writeUInt16LE(32,14);
  for(let i=40;i<40+32*32*4;i+=4){dib[i+2]=255;dib[i+3]=255;}
  const bmpHeader=Buffer.from(header);bmpHeader.writeUInt32LE(dib.length,14);
  const bmpIcon=await shareImage({favicon:'data:image/x-icon;base64,'+Buffer.concat([bmpHeader,dib]).toString('base64')},'icon');
  assert.equal((await sharp(bmpIcon.bytes).metadata()).height,64);
  assert.notEqual(bmpIcon.version,icon.version);
  const previous=process.env.APP_URL;
  try {
    process.env.APP_URL='https://public.example.test/private?ticket=secret';
    assert.equal(websiteUrl('http://internal:3000/'),'https://public.example.test/');
    process.env.APP_URL='https://user:password@example.test/';
    assert.equal(websiteUrl('https://fallback.example.test/path'),'https://fallback.example.test/');
  } finally { if(previous===undefined)delete process.env.APP_URL;else process.env.APP_URL=previous; }
  assert.equal(await shareImage({},'logo'),null);
  assert.equal(await shareImage({mode:'image',logo:'data:image/png;base64,bm90LXBuZw=='},'logo'),null);
  const fallback=await shareImage({mode:'text',logo:'ignored',bannerMode:'image',bannerLogo:dataUrl(png)},'logo');
  assert.equal(fallback.width,480);
  const html=await renderShareHead(template,{name:'My Site'},'https://example.test');
  assert.match(html,/<title>My Site — Membership<\/title>/);
  assert.doesNotMatch(html,/og:image|rel="icon"/);
  assert.equal(payload(html).component.components.length,2);
});

test('branding controls expose compact preview text and the homepage invite lives below Membership', async () => {
  const { BrandingSettings }=await tsImport('../src/components/BrandingSettings.tsx',import.meta.url);
  const { SalesLanding }=await tsImport('../src/components/SalesLanding.tsx',import.meta.url);
  const form=renderToStaticMarkup(React.createElement(BrandingSettings,{initial:{name:'Test'},onSaved:async()=>{}}));
  assert.match(form,/Embed title/); assert.match(form,/Embed description/); assert.match(form,/share-preview/);
  const props={config:{discordInviteUrl:'https://discord.gg/example'},selected:'monthly',onSelect:()=>{},mode:null,setMode:()=>{},onSignedIn:()=>{}};
  const landing=renderToStaticMarkup(React.createElement(SalesLanding,props));
  assert.match(landing,/href="https:\/\/discord.gg\/example"[^>]*>/);
  assert.ok(landing.indexOf('poster-discord')>landing.indexOf('poster-sub'));
  assert.match(landing,/Join our Discord/);
  const noInvite=renderToStaticMarkup(React.createElement(SalesLanding,{...props,config:{}}));
  assert.doesNotMatch(noInvite,/poster-discord/);
});
