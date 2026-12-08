import { provideOriel } from 'oriel-ui';
import { provideMockBridge } from '../app/mock/mock-bridge';

/** Providers every spec gets (angular.json › test › providersFile): zoneless, icons, and the mock bridge. */
export default [provideOriel(), provideMockBridge()];
