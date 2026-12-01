import type { EngineEnvironment, LocalModelRunner } from './types';
import { WebGpuSmolEngine } from './webgpu/engine';

/**
 * Single construction point for the local inference backend. To replace the
 * implementation, return another LocalModelRunner here; the screens and the
 * recipe codec do not need to change.
 */
export function createLocalModelRunner(environment: EngineEnvironment = {}): LocalModelRunner {
	return new WebGpuSmolEngine(environment);
}
