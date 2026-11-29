// Shared state of the extension system in the renderer.
import { Contributions } from '../../omg/contributions.js';

export const contributions = new Contributions();
export const omgState = { extensions: [], safeMode: { on: false, reason: null }, settings: { activeTheme: null }, recovery: [], failed: new Map() };
export const bus = new EventTarget();
export const changed = () => bus.dispatchEvent(new Event('omg-changed'));
