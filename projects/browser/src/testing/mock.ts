import { TestBed } from '@angular/core/testing';
import { ORIEL_BRIDGE } from '../app/bridge/bridge';
import type { MockBridge } from '../app/mock/mock-bridge';

/** The mock bridge the test providers installed, with its call log and state setters. */
export function mockBridge(): MockBridge {
  return TestBed.inject(ORIEL_BRIDGE) as MockBridge;
}
