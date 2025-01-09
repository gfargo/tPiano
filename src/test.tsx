import test from 'ava'
import { render } from 'ink-testing-library'
import React from 'react'
import App from './app.js'

test('renders piano interface', (t) => {
  const { lastFrame } = render(<App />)
  const output = lastFrame()
  
  // Ensure we have output before testing
  t.truthy(output, 'Output should not be undefined')
  
  if (output) {
    // Check for title
    t.true(output.includes('tPiano - Terminal Piano'))
    
    // Check for instructions
    t.true(output.includes('Press keys A-K to play notes'))
    
    // Check for some piano keys
    t.true(output.includes('A')) // C4
    t.true(output.includes('S')) // D4
    t.true(output.includes('D')) // E4
  }
})
