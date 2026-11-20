import {test} from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import {normalizeLogo,limitedLogoBody,LOGO_UPLOAD_LIMIT} from '../src/lib/brand-image';

test('logo uploads normalize PNG/JPEG/WebP, preserve aspect ratio and drop metadata',async()=>{
 for(const format of ['png','jpeg','webp'] as const){
  const source=await sharp({create:{width:700,height:350,channels:3,background:'#bd8e2d'}})[format]().toBuffer();
  const bytes=await normalizeLogo(source),meta=await sharp(bytes).metadata();
  assert.equal(meta.format,'png');assert.equal(meta.width,512);assert.equal(meta.height,256);assert.equal(meta.exif,undefined);
 }
});
test('logo uploads reject executable/vector content, invalid images and excessive pixels or bytes',async()=>{
 await assert.rejects(normalizeLogo(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>')),/INVALID_LOGO/);
 await assert.rejects(normalizeLogo(Buffer.from('not an image')));
 await assert.rejects(normalizeLogo(new Uint8Array(LOGO_UPLOAD_LIMIT+1)),/LOGO_TOO_LARGE/);
 const tooLarge=await sharp({create:{width:3000,height:3000,channels:3,background:'#fff'}}).png().toBuffer();await assert.rejects(normalizeLogo(tooLarge),/pixel limit/);
});
test('upload body limit checks actual streamed bytes even without a content-length',async()=>{
 const request=new Request('http://localhost',{method:'POST',body:new ReadableStream({start(c){c.enqueue(new Uint8Array(LOGO_UPLOAD_LIMIT+16385));c.close();}}),duplex:'half'} as RequestInit);
 await assert.rejects(limitedLogoBody(request),/LOGO_TOO_LARGE/);
 assert.equal((await limitedLogoBody(new Request('http://localhost',{method:'POST',body:'small'}))).toString(),'small');
});
