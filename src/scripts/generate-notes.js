import tone from 'tonegenerator';
import header from 'waveheader';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Function to calculate frequency for a given note
// Using the formula: f = 440 × 2^((n-49)/12) where n is the key number (A4 is key 49)
function getFrequency(note, octave) {
  const notes = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  const a4 = 49; // Key number for A4
  const a4freq = 440;
  
  // Calculate the key number
  let keyNumber = notes.indexOf(note) + (octave * 12);
  if (notes.indexOf(note) < 3) { // C through E# are in the next octave
    keyNumber += 12;
  }
  
  // Calculate the frequency
  return a4freq * Math.pow(2, (keyNumber - a4) / 12);
}

// Generate frequencies for all 88 piano keys (A0 to C8)
const noteFrequencies = {};
const notes = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const startOctave = 0;
const endOctave = 8;

// Start with A0
noteFrequencies['A0'] = 27.50;
noteFrequencies['A#0'] = 29.14;
noteFrequencies['B0'] = 30.87;

// Generate all other notes
for (let octave = 1; octave <= endOctave; octave++) {
  notes.forEach(note => {
    // Stop at C8
    if (octave === endOctave && note !== 'C') return;
    
    const noteName = `${note}${octave}`;
    noteFrequencies[noteName] = getFrequency(note, octave);
  });
}

// Ensure the output directory exists
const outputDir = path.join(__dirname, '../../assets/piano-sounds');
if (!fs.existsSync(outputDir)) {
  fs.mkdirSync(outputDir, { recursive: true });
}

// Generate a WAV file for each note
Object.entries(noteFrequencies).forEach(([note, freq]) => {
  const outputFile = path.join(outputDir, `${note.replace('#', 'sharp')}.wav`);
  const file = fs.createWriteStream(outputFile);

  // Generate tone data with envelope
  const samples = tone({
    freq,
    lengthInSecs: 3.0, // Longer duration for natural decay
    volume: Math.floor(tone.MAX_16 * 0.8), // Slightly reduced volume to prevent clipping
    rate: 44100,
    shape: 'sine' // Sine wave for a smoother sound
  });

  // Write WAV header
  file.write(header(samples.length * 2, {
    bitDepth: 16
  }));

  // Convert to 16-bit PCM
  const data = Int16Array.from(samples);
  const size = data.length * 2; // 2 bytes per sample
  const buffer = Buffer.allocUnsafe(size);

  data.forEach((value, index) => {
    buffer.writeInt16LE(value, index * 2);
  });

  file.write(buffer);
  file.end();

  console.log(`Generated ${outputFile}`);
});

console.log('All notes generated successfully!');