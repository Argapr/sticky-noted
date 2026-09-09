# Sticky Notes

Aplikasi desktop sticky notes dengan Tauri v2 (Rust) + React 19 + TypeScript.
Catatan tidak berupa kotak yang berserakan di desktop, tapi **nempel di tepi kanan
layar sebagai rail**: diam sebagai sliver tipis, melebar saat di-hover, memunculkan
preview saat tab-nya di-hover, dan membuka note card saat diklik.

## Alur interaksi

| Keadaan | Yang terlihat |
| --- | --- |
| Diam | Sliver warna selebar 14 px, saling tumpuk seperti tumpukan kertas, menempel di tepi kanan layar |
| Belum ada catatan | Satu sliver putih **+ Catatan** sebagai titik masuk pertama |
| Hover rail | Tab mengembang jadi kipas bertingkat — tiap tab menjulur 9 px lebih ke kiri daripada tab di atasnya — label judul terbaca vertikal, tombol **+** muncul |
| Hover satu tab | Tab-nya terangkat ke depan tumpukan (melebar 8 px lagi, tepi kanannya tetap menempel layar), kartu preview meluncur ke kiri: judul + 3 baris pertama isinya |
| Klik tab | Note card terbuka sebagai window sendiri, rail menciut lagi |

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

Kalau cuma mau lihat tampilannya, **jangan pakai `npm run tauri dev`** — perintah itu
ikut meng-compile Rust dan akan berhenti di error `link.exe` selama Build Tools belum
terpasang. Cukup:

```bash
npm run dev
```

Lalu buka <http://localhost:1420>. [`src/dev-mock.ts`](src/dev-mock.ts) men-stub
`__TAURI_INTERNALS__` sehingga `getCurrentWindow()` dan `invoke()` bekerja tanpa Rust.
Mock ini di belakang guard `import.meta.env.DEV` dan **tidak ikut ke bundle produksi**.

- **Halamannya memang terlihat hampir kosong** — rail itu memang cuma sliver setipis
  14 px yang menempel di **tepi kanan** viewport. Arahkan pointer ke tepi kanan layar
  untuk membukanya.
- Saat pertama kali dibuka, mock mengisi 4 catatan contoh supaya rail langsung ada
  isinya. Kalau semua catatan dihapus, yang tersisa adalah satu sliver putih
  **+ Catatan** untuk bikin catatan pertama.
- Klik tab membuka note sebagai popup browser di `/?window=note-<id>`.
- Note disimpan di `localStorage` **hanya oleh mock ini**, karena popup adalah konteks JS
  terpisah. Kode aplikasi tidak pernah menyentuh `localStorage`.
- Reset data preview (dan munculkan lagi contohnya):
  `localStorage.removeItem("sticky-notes-dev-mock")`.

Yang **tidak** bisa dinilai lewat preview browser: transparansi, always-on-top, tray,
hotkey global, drag region, persistensi ke `notes.json`, dan — paling terasa — rail
yang window-nya melebar/menciut mengikuti hover. Di browser rail cuma di-layout ke
tepi viewport.

## Arsitektur

- **Rail = satu window permanen.** Dibuat di `setup()` dengan label `rail`, transparan,
  tanpa dekorasi, always-on-top, `skipTaskbar`, dan `focused(false)` supaya hover tidak
  merebut fokus dari aplikasi yang sedang dipakai.
- **Lebar rail diatur dari Rust, bukan CSS saja.** Window-nya cuma selebar 18 px saat
  diam supaya klik tetap tembus ke desktop di belakangnya; saat pointer masuk, frontend
  memanggil `set_rail_expanded(true)` dan Rust melebarkannya ke 430 px sambil menahan
  tepi kanannya tetap menempel ke layar. Menciut kembali ditunda ~220 ms supaya animasi
  CSS-nya selesai dulu. Kedua angka itu cuma ada di `lib.rs`; CSS di `App.css` harus
  muat di dalam lebar 430 px itu (strip + jarak + kartu preview).
- **Posisi rail dihitung dari `work_area()` monitor**, jadi otomatis tidak menimpa taskbar.
- **Satu note = satu `WebviewWindow`**, dibuka on-demand dari rail (bukan di-restore
  semuanya saat startup). Semua window memuat `index.html` yang sama;
  [`src/App.tsx`](src/App.tsx) membaca `getCurrentWindow().label` untuk memutuskan apa
  yang di-render: label berawalan `note-` → `NoteWindow`, selain itu → `Rail`.
- **Rust adalah satu-satunya sumber kebenaran data.** Semua note disimpan di `notes.json`
  lewat `tauri-plugin-store` dan hanya disentuh dari [`src-tauri/src/lib.rs`](src-tauri/src/lib.rs).
  Frontend tidak pernah mengakses store langsung — selalu lewat `invoke()`, dan tidak
  memakai `localStorage`/`sessionStorage`.

### Commands (Rust → frontend)

| Command | Keterangan |
| --- | --- |
| `list_notes()` | Semua note — dipakai rail untuk menggambar tab |
| `get_note(id)` | Ambil satu note (`null` kalau sudah dihapus) |
| `create_note()` | Generate UUID, simpan default, spawn window, return note-nya |
| `open_note(id)` | Buka window note (atau fokuskan kalau sudah terbuka) |
| `save_note(id, title, content)` | Auto-save, debounce 400 ms, return timestamp simpan |
| `set_note_color(id, color)` | Ganti warna |
| `set_note_done(id, done)` | Toggle "Mark complete" |
| `set_note_pinned(id, pinned)` | Toggle always-on-top window note tsb. |
| `update_note_geometry(id, x, y, w, h)` | Dipanggil setelah move/resize, debounce 400 ms |
| `close_note_window(id)` | Tutup window, **note tetap ada** |
| `delete_note(id)` | Hapus dari store **dan** tutup window |
| `set_rail_expanded(expanded)` | Lebarkan/ciutkan window rail saat hover |
| `show_rail()` | Munculkan rail lagi dari tray |

Setiap kali store berubah, Rust `emit("notes-changed", <Vec<Note>>)` sehingga rail
menggambar ulang tabnya tanpa polling.

### Hotkey & tray

- Global hotkey **`Ctrl + Shift + N`** (macOS: `⌘ + Shift + N`) → catatan baru.
- Tray icon dengan menu **"Catatan Baru"**, **"Tampilkan Rail"**, dan **"Keluar"**.

## Struktur

```
sticky-notes/
├── src/
│   ├── App.tsx              # routing berdasarkan window label
│   ├── App.css
│   ├── main.tsx
│   ├── types.ts             # tipe Note + palet warna
│   └── components/
│       ├── Rail.tsx         # dok tepi layar: sliver → tab → peek
│       ├── NoteWindow.tsx   # note card
│       └── ColorPicker.tsx
└── src-tauri/
    ├── src/lib.rs           # commands, rail geometry, tray, shortcut
    ├── src/main.rs
    ├── capabilities/default.json
    ├── Cargo.toml
    └── tauri.conf.json
```

## Catatan perilaku

- **Close ≠ Delete.** Tombol **Close** cuma menutup window; note-nya tetap ada di rail.
  Hanya **Delete** yang menghapus permanen dari store.
- **Mark complete** menyimpan note tapi menandainya selesai: tabnya jadi pudar dan
  judulnya dicoret, baik di rail maupun di kartu preview.
- Ikon **✦** di header note menyalakan always-on-top khusus untuk note itu.
- Rail selalu hidup, jadi app tidak berhenti waktu semua note ditutup. Keluar lewat tray.
- Tab di rail **bertumpuk dua arah** (lihat `App.css`): secara vertikal tiap tab menyelip
  di bawah tab berikutnya (`--tab-overlap`), dan secara horizontal tiap tab menjulur
  lebih ke kiri daripada tab di atasnya (`--stair-step`) sehingga terbentuk kipas.
  Label ditaruh di pita tengah yang tidak pernah tertutup tetangganya.
- Tangga horizontalnya dibatasi `MAX_STAIR_DEPTH` (5) di `Rail.tsx` supaya kipasnya tetap
  muat di lebar window rail 430 px; catatan ke-7 dan seterusnya memakai anak tangga
  terdalam yang sama.
- Tiap catatan makan ~72 px tinggi, jadi di layar 1080p rail muat sekitar 10 tab; lebih
  dari itu tumpukannya terpotong karena rail belum bisa di-scroll.
- `tauri.conf.json` tidak lagi mendeklarasikan window apa pun (`"windows": []`) — rail
  dibuat dari Rust supaya ukurannya bisa dihitung dari monitor.
- `macOSPrivateApi: true` diaktifkan karena window transparan membutuhkannya di macOS.
