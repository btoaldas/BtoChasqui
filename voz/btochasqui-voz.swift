// btochasqui-voz: transcribe un archivo de audio con el motor de voz de macOS
// (SpeechAnalyzer, macOS 26+), sin red de BtoChasqui.
// Compilar: swiftc -O -target <arm64|x86_64>-apple-macos12.0 btochasqui-voz.swift
//
//   btochasqui-voz <archivo> [idioma]     → texto por stdout, código 0
//   btochasqui-voz --comprobar [idioma]   → "ok <locale>" si el motor sirve
//   btochasqui-voz --wav <entrada> <salida> → WAV 16 kHz mono para whisper
//
// Errores por stderr con un código de una palabra, igual que el motor Node.
import AVFoundation
import Foundation
import Speech

func fallar(_ codigo: String, _ detalle: String = "", salida: Int32 = 1) -> Never {
    FileHandle.standardError.write(Data("\(codigo)\(detalle.isEmpty ? "" : ": \(detalle)")\n".utf8))
    exit(salida)
}

@available(macOS 26, *)
func preparar(_ idioma: String) async throws -> SpeechTranscriber {
    guard SpeechTranscriber.isAvailable else { fallar("apple_no_disponible", "este equipo no tiene el motor") }
    let pedido = idioma == "auto" ? Locale.current : Locale(identifier: idioma)
    guard let locale = await SpeechTranscriber.supportedLocale(equivalentTo: pedido) else {
        fallar("apple_idioma_no_soportado", pedido.identifier)
    }
    let transcriptor = SpeechTranscriber(locale: locale, transcriptionOptions: [], reportingOptions: [], attributeOptions: [])
    // El sistema baja su propio paquete de idioma la primera vez.
    if let instalacion = try await AssetInventory.assetInstallationRequest(supporting: [transcriptor]) {
        try await instalacion.downloadAndInstall()
    }
    return transcriptor
}

// Convierte cualquier audio que lea AVFoundation (incluido OGG/Opus de WhatsApp) a
// WAV PCM 16 kHz mono de 16 bits, lo que pide whisper: así la Mac no necesita ffmpeg.
func aWav(_ entrada: String, _ salida: String) -> Never {
    let origen: AVAudioFile
    do { origen = try AVAudioFile(forReading: URL(fileURLWithPath: entrada)) }
    catch { fallar("apple_audio_ilegible", error.localizedDescription) }
    guard let formato = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: 16_000, channels: 1, interleaved: false),
          let conversor = AVAudioConverter(from: origen.processingFormat, to: formato) else { fallar("wav_fallido", "formato") }
    let ajustes: [String: Any] = [AVFormatIDKey: kAudioFormatLinearPCM, AVSampleRateKey: 16_000, AVNumberOfChannelsKey: 1,
                                  AVLinearPCMBitDepthKey: 16, AVLinearPCMIsFloatKey: false, AVLinearPCMIsBigEndianKey: false]
    do {
        let destino = try AVAudioFile(forWriting: URL(fileURLWithPath: salida), settings: ajustes,
                                      commonFormat: .pcmFormatFloat32, interleaved: false)
        let bloque = AVAudioFrameCount(32_768)
        var terminado = false
        while true {
            guard let salidaBuf = AVAudioPCMBuffer(pcmFormat: formato, frameCapacity: bloque) else { fallar("wav_fallido", "memoria") }
            var error: NSError?
            let estado = conversor.convert(to: salidaBuf, error: &error) { _, estadoEntrada in
                if terminado { estadoEntrada.pointee = .endOfStream; return nil }
                guard let buf = AVAudioPCMBuffer(pcmFormat: origen.processingFormat, frameCapacity: bloque),
                      (try? origen.read(into: buf)) != nil, buf.frameLength > 0 else {
                    terminado = true; estadoEntrada.pointee = .endOfStream; return nil
                }
                estadoEntrada.pointee = .haveData
                return buf
            }
            if let error { throw error }
            if salidaBuf.frameLength > 0 { try destino.write(from: salidaBuf) }
            if estado == .endOfStream || estado == .error { break }
        }
    } catch { fallar("wav_fallido", error.localizedDescription) }
    exit(0)
}

let args = Array(CommandLine.arguments.dropFirst())
guard let primero = args.first else {
    fallar("uso", "btochasqui-voz <archivo> [idioma] | --comprobar [idioma] | --wav <entrada> <salida>", salida: 2)
}
if primero == "--wav" {
    guard args.count == 3 else { fallar("uso", "btochasqui-voz --wav <entrada> <salida>", salida: 2) }
    aWav(args[1], args[2])
}
let idioma = args.count > 1 ? args[1] : "es"
// El binario arranca desde macOS 12 para que `--wav` sirva en cualquier Mac;
// transcribir exige el motor de macOS 26.
if #available(macOS 26, *) { await transcribirConApple(primero, idioma) }
fallar("apple_no_disponible", "requiere macOS 26 o posterior")

@available(macOS 26, *)
func transcribirConApple(_ primero: String, _ idioma: String) async {
    do {
        let transcriptor = try await preparar(idioma)
        if primero == "--comprobar" {
            print("ok \(transcriptor.selectedLocales.map(\.identifier).joined(separator: ","))")
            exit(0)
        }
        let archivo: AVAudioFile
        do { archivo = try AVAudioFile(forReading: URL(fileURLWithPath: primero)) }
        catch { fallar("apple_audio_ilegible", error.localizedDescription) }
        let analizador = SpeechAnalyzer(modules: [transcriptor])
        async let texto: String = {
            var partes: [String] = []
            for try await r in transcriptor.results where r.isFinal { partes.append(String(r.text.characters)) }
            return partes.joined(separator: " ")
        }()
        if let ultimo = try await analizador.analyzeSequence(from: archivo) {
            try await analizador.finalizeAndFinish(through: ultimo)
        } else {
            await analizador.cancelAndFinishNow()
        }
        print(try await texto.trimmingCharacters(in: .whitespacesAndNewlines))
        exit(0)
    } catch {
        fallar("apple_fallido", error.localizedDescription)
    }
}
