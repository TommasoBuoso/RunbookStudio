import { expect, test } from 'bun:test';
import { archiveFolderName } from './projects';

test('extracts final folder name from Windows, UNC, and POSIX paths', () => {
  expect(archiveFolderName('C:\\Archivio')).toBe('Archivio');
  expect(archiveFolderName('C:\\Users\\mario\\Documents\\Mio Archivio\\')).toBe('Mio Archivio');
  expect(archiveFolderName('\\\\server\\share\\Guide\\')).toBe('Guide');
  expect(archiveFolderName('/home/mario/archivio///')).toBe('archivio');
  expect(archiveFolderName('Archivio')).toBe('Archivio');
});

test('falls back cleanly for root and empty paths', () => {
  expect(archiveFolderName('C:\\')).toBe('C:');
  expect(archiveFolderName('/')).toBe('/');
  expect(archiveFolderName('   ')).toBe('');
});
