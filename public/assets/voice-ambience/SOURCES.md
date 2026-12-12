# Voice Ambience & Foley Audio Sources

Все аудиофайлы в этом каталоге подготовлены из реальных полевых и студийных записей под открытыми лицензиями **CC0 1.0 Universal** / **Public Domain**, без синтетических генераторов шума или искусственных сигналов. Обработка выполнена через `ffmpeg` (бесшовный overlap-add кроссфейд для зацикливания фонов, тёплая эквализация `highpass`/`lowpass` под речевой диапазон и консервативная нормализация уровня).

## Атмосфера помещения (Ambience Loops)

| Файл | Сцена | Исходная запись | Источник и автор | Лицензия | Обработка (`ffmpeg`) |
| --- | --- | --- | --- | --- | --- |
| `room-tone.mp3` | Воздух линии (`room_tone`) | `AMBAir_Night noisy urban ambience; air only; interior_CS_USC.mp3` | [SSE_Library_AMBIENCE (Internet Archive / Sunset Editorial, USC)](https://archive.org/download/SSE_Library_AMBIENCE/AIR/AMBAir_Night%20noisy%20urban%20ambience%3B%20air%20only%3B%20interior_CS_USC.mp3) | CC0 1.0 Universal | 3-кратная стыковка `acrossfade`, бесшовный цикл 14 с, `highpass=65,lowpass=2200`, norm `-24 dB` |
| `quiet-office.mp3` | Тихий офис (`quiet_office`) | `AMBOffc_Manipulating small objects indoors; room_CS_USC.mp3` | [SSE_Library_AMBIENCE (Internet Archive / Sunset Editorial, USC)](https://archive.org/download/SSE_Library_AMBIENCE/OFFICE/AMBOffc_Manipulating%20small%20objects%20indoors%3B%20room_CS_USC.mp3) | CC0 1.0 Universal | Фрагмент 21–39 с без резких ударов, бесшовный цикл 16 с, `highpass=85,lowpass=3600`, norm `-24 dB` |
| `sales-floor.mp3` | Отдел продаж (`sales_floor`) | `AMBPubl_Serious walla in government chamber_CS_USC.mp3` | [SSE_Library_AMBIENCE (Internet Archive / Sunset Editorial, USC)](https://archive.org/download/SSE_Library_AMBIENCE/PUBLIC%20PLACE/AMBPubl_Serious%20walla%20in%20government%20chamber_CS_USC.mp3) | CC0 1.0 Universal | Неразборчивый деловой гул, бесшовный цикл 16 с, `highpass=110,lowpass=3200`, norm `-23 dB` |
| `reception.mp3` | Ресепшн / клиника (`reception`) | `AMBPubl_Hotel lobby; bg walla_CS_USC.mp3` | [SSE_Library_AMBIENCE (Internet Archive / Sunset Editorial, USC)](https://archive.org/download/SSE_Library_AMBIENCE/PUBLIC%20PLACE/AMBPubl_Hotel%20lobby%3B%20bg%20walla_CS_USC.mp3) | CC0 1.0 Universal | Спокойный зал ожидания (18–36 с), бесшовный цикл 16 с, `highpass=90,lowpass=3400`, norm `-24 dB` |
| `cozy-studio.mp3` | Студия / коворкинг (`cozy_studio`) | `AMBRest_Cafe ambience; good walla_CS_USC.mp3` | [SSE_Library_AMBIENCE (Internet Archive / Sunset Editorial, USC)](https://archive.org/download/SSE_Library_AMBIENCE/RESTAURANT%20%26%20BAR/AMBRest_Cafe%20ambience%3B%20good%20walla_CS_USC.mp3) | CC0 1.0 Universal | Тёплый камерный фон (43–61 с), бесшовный цикл 16 с, `highpass=90,lowpass=3000`, norm `-24 dB` |

## Событийные звуки присутствия (Foley)

| Файл | Назначение | Исходная запись | Источник | Лицензия | Обработка (`ffmpeg`) |
| --- | --- | --- | --- | --- | --- |
| `key-1.mp3` – `key-6.mp3` | 6 отдельных ударов клавиш реальной ноутбучной клавиатуры | `File:Laptop_keyboard.ogg` | [Wikimedia Commons](https://commons.wikimedia.org/wiki/File:Laptop_keyboard.ogg) ([прямой файл](https://upload.wikimedia.org/wikipedia/commons/6/67/Laptop_keyboard.ogg)) | Public Domain | Нарезка 6 изолированных нажатий (115 мс), `highpass=130,lowpass=3400`, выравнивание пика `-7 dB` |
| `click.mp3` | Мягкий реальный клик мыши (нажатие + отпускание) | `File:Computer_mouse_single_click.ogg` | [Wikimedia Commons](https://commons.wikimedia.org/wiki/File:Computer_mouse_single_click.ogg) ([прямой файл](https://upload.wikimedia.org/wikipedia/commons/2/26/Computer_mouse_single_click.ogg)) | CC0 1.0 Universal | Срез 0.292–0.447 с, тёплый срез `highpass=110,lowpass=2400` без «пластика», пик `-10 dB` |
| `connect.mp3` | Натуральный сигнал снятия телефонной трубки в начале звонка | `R20-19-Lift and Hang Up Telephone Receiver.mp3` | [Red_Library_Communications (Internet Archive)](https://archive.org/download/Red_Library_Communications/R20-19-Lift%20and%20Hang%20Up%20Telephone%20Receiver.mp3) | CC0 1.0 Universal | Деликатный фрагмент подъёма трубки (0.24 с), `highpass=140,lowpass=2200`, пик `-10 dB` |
