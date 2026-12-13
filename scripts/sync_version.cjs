const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const pkgPath = path.join(__dirname, '../package.json');
const cargoPath = path.join(__dirname, '../src-tauri/Cargo.toml');
const cargoLockPath = path.join(__dirname, '../src-tauri/Cargo.lock');
const tauriConfigPath = path.join(__dirname, '../src-tauri/tauri.conf.json');
const websiteReleasesPath = path.join(__dirname, '../website/src/config/releases.ts');
const tauriDir = path.join(__dirname, '../src-tauri');

// 1. Read the newly bumped version from package.json
const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
const version = pkg.version;
if (!version) {
    console.error('Error: Missing version in package.json');
    process.exit(1);
}

// 2. Update [package] version in Cargo.toml
const cargoContent = fs.readFileSync(cargoPath, 'utf8');
const pkgHeaderIndex = cargoContent.search(/^\[package\][^\S\r\n]*(?:#.*)?$/m);
if (pkgHeaderIndex === -1) {
    console.error('Error: Could not find [package] section in src-tauri/Cargo.toml');
    process.exit(1);
}
const afterHeader = cargoContent.slice(pkgHeaderIndex);
const nextSectionRel = afterHeader.slice(1).search(/^\s*\[/m);
const pkgSectionEnd = nextSectionRel === -1 ? cargoContent.length : pkgHeaderIndex + 1 + nextSectionRel;
const pkgSection = cargoContent.slice(pkgHeaderIndex, pkgSectionEnd);
const versionLineRegex = /^(version\s*=\s*")[^"]*(")/m;
if (!versionLineRegex.test(pkgSection)) {
    console.error('Error: Could not find version field in [package] section of src-tauri/Cargo.toml');
    process.exit(1);
}
const updatedPkgSection = pkgSection.replace(versionLineRegex, `$1${version}$2`);
const updatedCargoContent =
    cargoContent.slice(0, pkgHeaderIndex) + updatedPkgSection + cargoContent.slice(pkgSectionEnd);
fs.writeFileSync(cargoPath, updatedCargoContent);

// 3. Update tauri.conf.json
const tauriConfig = JSON.parse(fs.readFileSync(tauriConfigPath, 'utf8'));
tauriConfig.version = version;
fs.writeFileSync(tauriConfigPath, JSON.stringify(tauriConfig, null, 2) + '\n');

// 4. Update Cargo.lock
try {
    console.log('Updating Cargo.lock...');
    try {
        execSync('cargo update -p typeread --offline', { cwd: tauriDir, stdio: 'pipe' });
    } catch (_offlineErr) {
        execSync('cargo tree --depth 0', { cwd: tauriDir, stdio: 'pipe' });
    }
} catch (error) {
    console.error('Failed to update Cargo.lock:', error.stderr ? error.stderr.toString() : error.message);
    process.exit(1);
}

// 5. Verify Cargo.lock contains the new version for typeread
const cargoLockContent = fs.readFileSync(cargoLockPath, 'utf8');
const lockPkgRegex = /\[\[package\]\]\r?\nname = "typeread"\r?\nversion = "([^"]+)"/;
const lockMatch = cargoLockContent.match(lockPkgRegex);
if (!lockMatch || lockMatch[1] !== version) {
    console.error(
        `Error: src-tauri/Cargo.lock verification failed. Expected typeread version "${version}", found "${lockMatch ? lockMatch[1] : 'none'}".`
    );
    process.exit(1);
}

// 6. Sync fallbackVersion in website/src/config/releases.ts if present
if (fs.existsSync(websiteReleasesPath)) {
    const releasesContent = fs.readFileSync(websiteReleasesPath, 'utf8');
    const fallbackRegex = /(fallbackVersion:\s*")[^"]*(")/;
    if (fallbackRegex.test(releasesContent)) {
        fs.writeFileSync(websiteReleasesPath, releasesContent.replace(fallbackRegex, `$1${version}$2`));
    }
}

console.log(`\nSynced version ${version} to Cargo, Tauri, and website configs.`);
