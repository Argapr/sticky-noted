# Sticky Notes

Aplikasi desktop sticky notes *always-on-top* dengan Tauri v2 (Rust) + React 19 + TypeScript.
Setiap catatan adalah **window terpisah** yang selalu di atas window lain, auto-save, dan
kembali muncul saat app dibuka lagi.

## Prasyarat

- Node.js 18+ (terpasang: v24.12.0)
- Rust stable (terpasang: 1.97.1, target `x86_64-pc-windows-msvc`)
- **Visual Studio 2022 Build Tools dengan workload "Desktop development with C++"** —
  belum terpasang di mesin ini. Tanpa ini `link.exe` tidak ada dan build Rust gagal.

  ```bash
  winget install --id Microsoft.VisualStudio.2022.BuildTools -e --override "--quiet --wait --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended"
  ```

  Buka terminal baru setelahnya, lalu pastikan `C:\Users\<user>\.cargo\bin` ada di PATH.

## Menjalankan

```bash
npm install
npm run tauri dev
```

Build rilis:

```bash
npm run tauri build
```

### Preview di browser (tanpa Rust)

Kalau Build Tools belum terpasang, UI-nya masih bisa dilihat di browser biasa:

```bash
npm run dev
```

Lalu buka <http://localhost:1420>. [`src/dev-mock.ts`](src/dev-mock.ts) men-stub
`__TAURI_INTERNALS__` sehingga `getCurrentWindow()` dan `invoke()` bekerja tanpa Rust.
Mock ini di belakang guard `import.meta.env.DEV` dan **tidak ikut ke bundle produksi**
(sudah diverifikasi: `npm run build` menghasilkan dist tanpa jejak mock).

- Manager tampil di `/`; klik **+ Catatan Baru** membuka note sebagai popup browser
  di `/?window=note-<id>`.
- Note disimpan di `localStorage` **hanya oleh mock ini**, karena popup adalah konteks JS
  terpisah. Kode aplikasi tidak pernah menyentuh `localStorage`.
- Reset data preview: `localStorage.removeItem("sticky-notes-dev-mock")`.

Yang **tidak** bisa dinilai lewat preview browser: transparansi window, always-on-top,
tray icon, hotkey global, drag region, dan persistensi ke `notes.json`. Semua itu hanya
ada di `npm run tauri dev`.

## Arsitektur

- **Satu note = satu `WebviewWindow`.** Semua window memuat `index.html` yang sama;
  [`src/App.tsx`](src/App.tsx) membaca `getCurrentWindow().label` untuk memutuskan apa
  yang di-render: label berawalan `note-` → `NoteWindow`, selain itu → `Manager`.
- **Rust adalah satu-satunya sumber kebenaran data.** Semua note disimpan di `notes.json`
  lewat `tauri-plugin-store` dan hanya disentuh dari [`src-tauri/src/lib.rs`](src-tauri/src/lib.rs).
  Frontend tidak pernah mengakses store langsung — selalu lewat `invoke()`, dan tidak memakai
  `localStorage`/`sessionStorage`.
- **Restore session** dilakukan di `setup()`: semua note dibaca dari store lalu window-nya
  di-spawn ulang dengan posisi, ukuran, isi, dan warna yang tersimpan.

### Commands (Rust → frontend)

| Command | Keterangan |
| --- | --- |
| `create_note()` | Generate UUID, simpan default, spawn window, return id |
| `get_note(id)` | Ambil satu note (`null` kalau sudah dihapus) |
| `list_notes()` | Semua note — dipakai manager untuk counter |
| `update_note(id, content)` | Auto-save isi, di-debounce 400 ms dari frontend |
| `update_note_color(id, color)` | Ganti warna |
| `update_note_geometry(id, x, y, width, height)` | Dipanggil setelah move/resize, debounce 400 ms |
| `close_note(id)` | Hapus dari store **dan** tutup window |

Setiap kali store berubah, Rust `emit("notes-changed", <jumlah>)` agar manager window
memperbarui counter-nya tanpa polling.

### Window note

`decorations: false`, `alwaysOnTop: true`, `transparent: true`, `resizable: true`,
`skipTaskbar: true`. Karena decorations dimatikan, titlebar-nya custom dan memakai
`data-tauri-drag-region`.

### Hotkey & tray

- Global hotkey **`Ctrl + Shift + N`** (macOS: `⌘ + Shift + N`) → catatan baru.
- Tray icon dengan menu **"Catatan Baru"** dan **"Keluar"**.

## Struktur

```
sticky-notes/
├── src/
│   ├── App.tsx              # routing berdasarkan window label
│   ├── App.css
│   ├── main.tsx
│   ├── types.ts             # tipe Note + palet warna
│   └── components/
│       ├── NoteWindow.tsx
│       ├── Manager.tsx
│       └── ColorPicker.tsx
└── src-tauri/
    ├── src/lib.rs           # commands, setup, tray, shortcut
    ├── src/main.rs
    ├── capabilities/default.json
    ├── Cargo.toml
    └── tauri.conf.json
```

## Catatan perilaku

- Tombol **×** pada note **menghapus** note secara permanen dari store, bukan sekadar
  menyembunyikan window.
- App mengikuti perilaku default Tauri: keluar saat window terakhir ditutup. Jadi kalau
  manager window ditutup dan tidak ada note tersisa, app berhenti. Selama masih ada note,
  app tetap hidup dan tray tetap aktif.
- Semua plugin memakai versi **2.x** (`tauri-plugin-store`, `tauri-plugin-global-shortcut`).
  Tray memakai `tauri::tray::TrayIconBuilder` bawaan, tanpa plugin tambahan.
- `macOSPrivateApi: true` diaktifkan di `tauri.conf.json` karena window transparan
  membutuhkannya di macOS.
