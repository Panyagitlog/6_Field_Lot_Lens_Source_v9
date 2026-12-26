'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {normalize,compare}=require('../../electron/ojt/verify.cjs');
const {codesFromText,words,inspectRegion}=require('../../electron/ojt/inspect-handwritten.cjs');
test('PDF and OCR text agree despite harmless whitespace differences',()=>{
  assert.equal(compare('Aarav Patil','Aarav\nPatil','Aarav Patil'),'MATCH');
  assert.equal(compare('DMCFSJU90001','DMCFSJU90001','DMCFSJU90002'),'PDF_MISMATCH');
  assert.equal(compare('student1@example.com','studentl@example.com','student1@example.com'),'OCR_REVIEW');
  assert.equal(normalize('  A  B  '),'a b');
});
test('Identity extractor flags readable handwritten mismatches',()=>{
  assert.deepEqual(codesFromText('Enrolment: DMCFSJU90001 '),['DMCFSJU90001']);
  assert.deepEqual(codesFromText('DMCFSJU90001 DMCFSJU90002'),['DMCFSJU90001','DMCFSJU90002']);
  assert.deepEqual(words('Aditya Suresh Patil'),['aditya','suresh','patil']);
});
test('Blank signature/seal region never automatically passes',()=>{
  const width=280,height=400,rgb=Buffer.alloc(width*height*3,255);
  const blank=inspectRegion({width,height,rgb},'facilitator',370);
  assert.equal(blank.signature,'NOT_CONFIRMED');assert.equal(blank.seal,'NOT_CONFIRMED');
});
