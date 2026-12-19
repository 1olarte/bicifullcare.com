/* Removes the sound from a video before it is published (web portfolio and Instagram).
   The video track is copied as it is (no re-encoding, so no quality loss and it is fast);
   only the audio track is dropped. Library: Mediabunny (MPL-2.0), loaded only when needed. */
(function(){
let lib = null;
async function mute(blob){
  try {
    const MB = lib || (lib = await import('/app/vendor/mediabunny.min.mjs'));
    const input = new MB.Input({ source: new MB.BlobSource(blob), formats: MB.ALL_FORMATS });
    if(!(await input.getAudioTracks()).length) return blob;   // already silent
    const output = new MB.Output({ format: new MB.Mp4OutputFormat({ fastStart: 'in-memory' }), target: new MB.BufferTarget() });
    const conv = await MB.Conversion.init({ input, output, audio: { discard: true }, showWarnings: false });
    if(!conv.isValid) throw new Error('conversion not valid');
    await conv.execute();
    return new Blob([output.target.buffer], { type: 'video/mp4' });
  } catch(e){ console.warn('mute failed, publishing with sound', e); return null; }
}
window.MUTE = mute;
})();
