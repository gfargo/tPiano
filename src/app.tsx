import { Box, Text, useInput } from 'ink';
import path from 'path';
import player from 'play-sound';
import React, { useState, useCallback } from 'react';
import { fileURLToPath } from 'url';

// Get the project root directory
const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// Initialize audio player
const audioPlayer = player({});

// Define types
type KeyMap = {
  [key: string]: string;
}

// Define base piano key mappings (computer keyboard to note names without octave)
const baseKeyMap: KeyMap = {
  'a': 'C',
  'w': 'C#',
  's': 'D',
  'e': 'D#',
  'd': 'E',
  'f': 'F',
  't': 'F#',
  'g': 'G',
  'y': 'G#',
  'h': 'A',
  'u': 'A#',
  'j': 'B',
  'k': 'C' // Next octave C
}

// Piano component to display a single key
const PianoKey = ({ 
  isBlack, 
  isPressed, 
  label,
  isFirstInOctave = false,
  isLastInOctave = false 
}: { 
  isBlack: boolean; 
  isPressed: boolean;
  label: string;
  isFirstInOctave?: boolean;
  isLastInOctave?: boolean;
}) => {
  const keyWidth = 6;
  const keyHeight = isBlack ? 2 : 3;

  // Determine border color based on key state and position
  const getBorderColor = () => {
    if (isPressed) return 'blue';
    if (isFirstInOctave) return 'yellow';
    if (isLastInOctave) return 'magenta';
    return undefined;
  };

  return (
    <Box 
      borderStyle="round"
      borderColor={getBorderColor()}
      width={keyWidth}
      height={keyHeight}
      marginRight={isBlack ? 2 : 0}
    >
      <Text 
        backgroundColor={isPressed ? 'blue' : (isBlack ? 'black' : 'white')}
        color={isBlack ? 'white' : 'black'} 
        wrap="truncate"
        bold={isPressed}
        dimColor={!isPressed && !isBlack}
      >
        {label.padStart(keyWidth - 2, ' ')}
      </Text>
    </Box>
  );
};

const App: React.FC = () => {
  const [pressedKeys, setPressedKeys] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [currentOctave, setCurrentOctave] = useState(4); // Start at octave 4
  const [displayedOctaves, setDisplayedOctaves] = useState(2); // Number of octaves to display

  // Keep track of active audio processes
  const audioProcesses = React.useRef<{ [key: string]: any }>({});

  // Function to get sound file path for a note
  const getSoundFilePath = useCallback((note: string) => {
    return path.join(projectRoot, 'assets', 'piano-sounds', `${note.replace('#', 'sharp')}.wav`);
  }, []);

  // Function to play a note
  const playNote = useCallback((note: string) => {
    const soundFile = getSoundFilePath(note);

    try {
      // Stop any existing playback of this note
      if (audioProcesses.current[note]) {
        audioProcesses.current[note].kill();
      }

      const audio = audioPlayer.play(soundFile, (err) => {
        if (err && err.killed !== true) {
          console.error(`Error playing note ${note}:`, err);
          setError(`Failed to play note ${note}`);
        }
      });

      if (audio) {
        audioProcesses.current[note] = audio;
      }
    } catch (err) {
      console.error(`Error playing note ${note}:`, err);
      setError(`Failed to play note ${note}`);
    }
  }, [getSoundFilePath]);

  // Function to stop a note
  const stopNote = useCallback((note: string) => {
    if (audioProcesses.current[note]) {
      audioProcesses.current[note].kill();
      delete audioProcesses.current[note];
    }
  }, []);

  // Handle keyboard input
  useInput((input, key) => {
    // Handle arrow keys for octave and display control
    if (key.upArrow) {
      setCurrentOctave(prev => Math.min(prev + 1, 7));
      return;
    }
    if (key.downArrow) {
      setCurrentOctave(prev => Math.max(prev - 1, 1));
      return;
    }
    if (key.leftArrow) {
      setDisplayedOctaves(prev => Math.max(prev - 1, 1));
      return;
    }
    if (key.rightArrow) {
      setDisplayedOctaves(prev => Math.min(prev + 1, 3));
      return;
    }

    const lowercaseInput = input.toLowerCase();
    
    // Handle note keys
    if (lowercaseInput in baseKeyMap) {
      const baseNote = baseKeyMap[lowercaseInput as keyof typeof baseKeyMap];
      const octave = baseNote === 'C' && lowercaseInput === 'k' ? currentOctave + 1 : currentOctave;
      const fullNote = `${baseNote}${octave}`;

      // If the key is not already pressed, play the note
      if (!pressedKeys.has(lowercaseInput)) {
        setPressedKeys(prev => new Set([...prev, lowercaseInput]));
        playNote(fullNote);
      }
    }

    // If we're not getting any input but have pressed keys, assume they've been released
    if (!input && pressedKeys.size > 0) {
      // Stop all currently playing notes
      pressedKeys.forEach(key => {
        const baseNote = baseKeyMap[key as keyof typeof baseKeyMap];
        const octave = baseNote === 'C' && key === 'k' ? currentOctave + 1 : currentOctave;
        const fullNote = `${baseNote}${octave}`;
        stopNote(fullNote);
      });
      setPressedKeys(new Set());
    }
  });

  // Render piano keys
  const renderPianoKeys = useCallback(() => {
    const baseWhiteKeys = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
    const baseBlackKeys = ['C#', 'D#', 'F#', 'G#', 'A#'];

    // Function to find keyboard key for a note
    const findKeyForNote = (note: string, octave: number) => {
      return Object.entries(baseKeyMap).find(([_, n]) => {
        if (note === 'C' && octave === currentOctave + 1) {
          return n === 'C' && _ === 'k';
        }
        return n === note;
      })?.[0];
    };

    // Generate octave ranges to display
    const octaves = Array.from(
      { length: displayedOctaves }, 
      (_, i) => currentOctave + i
    ).filter(oct => oct <= 7);

    return (
      <Box flexDirection="column">
        {/* Black keys row */}
        <Box>
          {octaves.map((octave, octaveIndex) => (
            <Box key={`black-${octave}`}>
              <Box width={3}></Box>
              {baseBlackKeys.map((note) => {
                // Skip black keys after B in the last octave
                if (octaveIndex === octaves.length - 1 && baseBlackKeys.indexOf(note) < 2) {
                  const keyboardKey = findKeyForNote(note, octave);
                  const noteWithOctave = `${note}${octave}`;
                  return (
                    <Box key={noteWithOctave}>
                      <PianoKey
                        isBlack={true}
                        isPressed={keyboardKey ? pressedKeys.has(keyboardKey) : false}
                        label={keyboardKey?.toUpperCase() || ''}
                        isFirstInOctave={note === 'C#'}
                        isLastInOctave={note === 'A#'}
                      />
                    </Box>
                  );
                }
                return null;
              })}
            </Box>
          ))}
        </Box>
        {/* White keys row */}
        <Box>
          {octaves.map((octave, octaveIndex) => (
            <Box key={`white-${octave}`} borderStyle="single" borderColor="gray">
              {baseWhiteKeys.map((note, noteIndex) => {
                // Only show up to C in the last octave
                if (octaveIndex === octaves.length - 1 && noteIndex > 0) {
                  return null;
                }
                const keyboardKey = findKeyForNote(note, octave);
                const noteWithOctave = `${note}${octave}`;
                return (
                  <PianoKey
                    key={noteWithOctave}
                    isBlack={false}
                    isPressed={keyboardKey ? pressedKeys.has(keyboardKey) : false}
                    label={keyboardKey?.toUpperCase() || ''}
                    isFirstInOctave={note === 'C'}
                    isLastInOctave={note === 'B'}
                  />
                );
              })}
            </Box>
          ))}
        </Box>
      </Box>
    );
  }, [currentOctave, displayedOctaves, pressedKeys]);

  return (
    <Box flexDirection="column" padding={1}>
      <Box>
        <Text bold>tPiano - Terminal Piano </Text>
        <Text dimColor>{`(Octave: ${currentOctave}, Display: ${displayedOctaves} octaves)`}</Text>
      </Box>
      <Box marginY={1}>
        {renderPianoKeys()}
      </Box>
      <Box flexDirection="column" marginTop={1}>
        <Text>Controls:</Text>
        <Text dimColor> • A-K: Play white keys</Text>
        <Text dimColor> • W, E, T, Y, U: Play black keys</Text>
        <Text dimColor> • ↑/↓: Change current octave ({currentOctave})</Text>
        <Text dimColor> • ←/→: Adjust displayed octaves ({displayedOctaves})</Text>
      </Box>
      {error && (
        <Box marginY={1}>
          <Text color="red">{error}</Text>
        </Box>
      )}
    </Box>
  );
};

export default App;