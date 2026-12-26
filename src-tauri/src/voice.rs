//! 离线中文听写和朗读。只接收内存中的 16 kHz 单声道 PCM，不打开设备或网络。
use std::time::{Duration, Instant};
use windows::{
    core::{w, Error, IUnknown, Interface, Result, GUID, PCWSTR, PWSTR},
    Win32::{
        Media::{Audio::WAVEFORMATEX, Speech::*},
        System::Com::*,
        UI::Shell::SHCreateMemStream,
    },
};

// Windows SDK sapi.h 中的 SpeechAudioFormatGUIDWave。
const WAVE_GUID: GUID = GUID::from_u128(0xc31adbae_527f_4ff5_a230_f62bb61ff70c);

struct Apartment;
impl Apartment {
    fn begin() -> Result<Self> {
        unsafe {
            CoInitializeEx(None, COINIT_MULTITHREADED).ok()?;
        }
        Ok(Self)
    }
}
impl Drop for Apartment {
    fn drop(&mut self) {
        unsafe { CoUninitialize() }
    }
}

unsafe fn chinese(id: PCWSTR) -> Result<ISpObjectToken> {
    let cat: ISpObjectTokenCategory =
        CoCreateInstance(&SpObjectTokenCategory, None, CLSCTX_INPROC_SERVER)?;
    cat.SetId(id, false)?;
    cat.EnumTokens(w!("Language=804"), PCWSTR::null())?.Item(0)
}

unsafe fn stream(bytes: Option<&[u8]>) -> Result<(IStream, ISpStream)> {
    let mem = SHCreateMemStream(bytes)
        .ok_or_else(|| Error::from(windows::Win32::Foundation::E_OUTOFMEMORY))?;
    let audio: ISpStream = CoCreateInstance(&SpStream, None, CLSCTX_INPROC_SERVER)?;
    let format = WAVEFORMATEX {
        wFormatTag: 1,
        nChannels: 1,
        nSamplesPerSec: 16000,
        nAvgBytesPerSec: 32000,
        nBlockAlign: 2,
        wBitsPerSample: 16,
        cbSize: 0,
    };
    audio.SetBaseStream(&mem, &WAVE_GUID, &format)?;
    Ok((mem, audio))
}

pub fn synthesize(text: &str) -> Result<Vec<u8>> {
    let _apt = Apartment::begin()?;
    unsafe {
        let voice: ISpVoice = CoCreateInstance(&SpVoice, None, CLSCTX_INPROC_SERVER)?;
        voice.SetVoice(&chinese(SPCAT_VOICES)?)?;
        let (mem, audio) = stream(None)?;
        voice.SetOutput(&audio, false)?;
        let words: Vec<u16> = text.encode_utf16().chain([0]).collect();
        voice.Speak(PCWSTR(words.as_ptr()), SPF_IS_NOT_XML.0 as u32, None)?;
        let mut end = 0;
        mem.Seek(0, STREAM_SEEK_END, Some(&mut end))?;
        mem.Seek(0, STREAM_SEEK_SET, None)?;
        let mut pcm = vec![0u8; end.min(32000 * 90) as usize];
        let mut count = 0;
        mem.Read(pcm.as_mut_ptr().cast(), pcm.len() as u32, Some(&mut count))
            .ok()?;
        pcm.truncate(count as usize);
        Ok(pcm)
    }
}

pub fn transcribe(pcm: &[u8]) -> Result<String> {
    let _apt = Apartment::begin()?;
    unsafe {
        let recognizer: ISpRecognizer =
            CoCreateInstance(&SpInprocRecognizer, None, CLSCTX_INPROC_SERVER)?;
        recognizer.SetRecognizer(&chinese(SPCAT_RECOGNIZERS)?)?;
        let (_mem, audio) = stream(Some(pcm))?;
        recognizer.SetInput(&audio, true)?;
        let context = recognizer.CreateRecoContext()?;
        context.SetNotifyWin32Event()?;
        let mask = [
            SPEI_RESERVED1,
            SPEI_RESERVED2,
            SPEI_RECOGNITION,
            SPEI_END_SR_STREAM,
        ]
        .iter()
        .fold(0u64, |bits, e| bits | (1u64 << e.0));
        context.SetInterest(mask, mask)?;
        let grammar = context.CreateGrammar(1)?;
        grammar.LoadDictation(PCWSTR::null(), SPLO_STATIC)?;
        grammar.SetDictationState(SPRS_ACTIVE)?;
        recognizer.SetRecoState(SPRST_ACTIVE)?;
        let deadline = Instant::now() + Duration::from_secs(15);
        let mut text = String::new();
        while Instant::now() < deadline {
            context.WaitForNotifyEvent(250)?;
            loop {
                let mut evt = SPEVENT::default();
                let mut count = 0;
                context.GetEvents(1, &mut evt, &mut count)?;
                if count == 0 {
                    break;
                }
                let id = evt._bitfield & 0xffff;
                // GetEvents 将对象引用的所有权交给调用者。仅接管声明为 COM 对象的参数。
                if (evt._bitfield >> 16) == SPET_LPARAM_IS_OBJECT.0 && evt.lParam.0 != 0 {
                    let object = IUnknown::from_raw(evt.lParam.0 as *mut _);
                    if id == SPEI_RECOGNITION.0 {
                        let result = object.cast::<ISpRecoResult>()?;
                        let mut value = PWSTR::null();
                        result.GetText(0, u32::MAX, true, &mut value, None)?;
                        if !value.is_null() {
                            let s = value.to_string().unwrap_or_default();
                            CoTaskMemFree(Some(value.0.cast()));
                            text.push_str(s.trim());
                        }
                    }
                }
                if id == SPEI_END_SR_STREAM.0 {
                    return Ok(text);
                }
            }
        }
        Err(Error::from(windows::Win32::Foundation::E_ABORT))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    #[ignore = "需要本机简体中文听写与语音合成包"]
    fn offline_round_trip() {
        for sample in ["你好", "刚才发生了什么", "你能看到我的屏幕吗"] {
            let t = Instant::now();
            let mut audio = synthesize(sample).expect("TTS");
            assert!(audio.len() > 3200);
            audio.resize(audio.len() + 24000, 0);
            let text = transcribe(&audio).expect("ASR");
            println!("{} -> {} ({:?})", sample, text, t.elapsed());
            assert!(!text.trim().is_empty());
        }
    }
}
