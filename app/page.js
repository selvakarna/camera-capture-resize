"use client";

import { useRef, useState, useCallback, useEffect } from "react";

export default function Home() {
  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const fileInputRef = useRef(null);

  const [streaming, setStreaming] = useState(false);
  const [capturedDataUrl, setCapturedDataUrl] = useState(null);
  const [targetSize, setTargetSize] = useState(200);
  const [targetUnit, setTargetUnit] = useState("KB");
  const [compressedBlob, setCompressedBlob] = useState(null);
  const [compressedUrl, setCompressedUrl] = useState(null);
  const [finalDimensions, setFinalDimensions] = useState(null);
  const [status, setStatus] = useState("");
  const [working, setWorking] = useState(false);

  // Background removal states
  const [bgRemoval, setBgRemoval] = useState(false);
  const [processingBg, setProcessingBg] = useState(false);

  // ---------------- CAMERA CONTROLS ----------------
  const startCamera = useCallback(async () => {
    try {
      setStatus("");
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "environment" },
        audio: false,
      });
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
      setStreaming(true);
    } catch (err) {
      setStatus("Camera access failed: " + err.message);
    }
  }, []);

  const stopCamera = useCallback(() => {
    const stream = videoRef.current?.srcObject;
    if (stream) {
      stream.getTracks().forEach((t) => t.stop());
    }
    if (videoRef.current) videoRef.current.srcObject = null;
    setStreaming(false);
  }, []);

  useEffect(() => {
    return () => stopCamera();
  }, [stopCamera]);

  // ---------------- CLIENT-SIDE BACKGROUND REMOVAL ----------------
  const removeBg = async (dataUrl) => {
    setProcessingBg(true);
    setStatus("Loading AI model & removing background... (first run may take 10-20s)");
    try {
      // Dynamic import keeps this heavy client-only library out of the server bundle
      const { removeBackground } = await import("@imgly/background-removal");

      const blob = await removeBackground(dataUrl, {
        progress: (key, current, total) => {
          setStatus(`Processing: ${key} (${current}/${total})`);
        },
      });

      // Convert result blob back to a data URL so the rest of the app works unchanged
      const reader = new FileReader();
      reader.onload = () => {
        setCapturedDataUrl(reader.result);
        setStatus("Background removed ✅. Set target size and click Resize.");
        setProcessingBg(false);
      };
      reader.readAsDataURL(blob);
    } catch (err) {
      setStatus("Background removal error: " + err.message);
      setProcessingBg(false);
    }
  };

  // ---------------- CAPTURE PHOTO ----------------
  const capturePhoto = async () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth) {
      setStatus("Camera not ready yet.");
      return;
    }
    const canvas = canvasRef.current;
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext("2d");
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL("image/png");

    setCompressedBlob(null);
    setCompressedUrl(null);
    setFinalDimensions(null);
    setCapturedDataUrl(dataUrl);

    if (bgRemoval) {
      await removeBg(dataUrl);
    } else {
      setStatus("Photo captured. Set a target size and click Resize.");
    }
  };

  // ---------------- SELECT FILE FROM DEVICE ----------------
  const handleFileSelect = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      const img = new Image();
      img.onload = async () => {
        const canvas = canvasRef.current;
        canvas.width = img.width;
        canvas.height = img.height;
        const ctx = canvas.getContext("2d");
        ctx.drawImage(img, 0, 0);
        const dataUrl = canvas.toDataURL("image/png");

        setCompressedBlob(null);
        setCompressedUrl(null);
        setFinalDimensions(null);
        setCapturedDataUrl(dataUrl);

        if (bgRemoval) {
          await removeBg(dataUrl);
        } else {
          setStatus("Image selected. Set a target size and click Resize.");
        }
      };
      img.src = ev.target.result;
    };
    reader.readAsDataURL(file);
  };

  // ---------------- TARGET SIZE HELPERS ----------------
  const getTargetBytes = () => {
    const n = Number(targetSize) || 0;
    return targetUnit === "MB" ? n * 1024 * 1024 : n * 1024;
  };

  // ---------------- COMPRESS / RESIZE TO TARGET ----------------
  const compressToTarget = async () => {
    if (!capturedDataUrl) {
      setStatus("Capture or select a photo first.");
      return;
    }
    setWorking(true);
    setStatus("Compressing...");

    const targetBytes = getTargetBytes();
    if (targetBytes <= 0) {
      setStatus("Enter a valid target size.");
      setWorking(false);
      return;
    }

    const img = new Image();
    await new Promise((res) => {
      img.onload = res;
      img.src = capturedDataUrl;
    });

    // Rough heuristic: 3 bytes per pixel for RGB raw estimate
    const rawEstimate = img.width * img.height * 3;

    // Initial scale estimate so resolution shrinks proportionally to target
    let scale = Math.min(1, Math.sqrt(targetBytes / rawEstimate) * 2.2);
    scale = Math.max(scale, 0.05);

    let finalBlob = null;
    let finalW = img.width;
    let finalH = img.height;

    for (let attempt = 0; attempt < 8; attempt++) {
      const w = Math.max(1, Math.round(img.width * scale));
      const h = Math.max(1, Math.round(img.height * scale));

      const tempCanvas = document.createElement("canvas");
      tempCanvas.width = w;
      tempCanvas.height = h;
      const ctx = tempCanvas.getContext("2d");
      ctx.drawImage(img, 0, 0, w, h);

      let low = 0.01;
      let high = 1.0;
      let bestBlob = null;

      for (let i = 0; i < 8; i++) {
        const quality = (low + high) / 2;
        const blob = await new Promise((resolve) =>
          tempCanvas.toBlob(resolve, "image/jpeg", quality)
        );
        if (!blob) break;
        if (blob.size > targetBytes) {
          high = quality;
        } else {
          bestBlob = blob;
          low = quality;
        }
      }

      if (bestBlob) {
        finalBlob = bestBlob;
        finalW = w;
        finalH = h;
        break;
      }

      scale *= 0.75;
    }

    if (!finalBlob) {
      setStatus("Could not reach target size even after shrinking. Try a larger target.");
      setWorking(false);
      return;
    }

    setCompressedBlob(finalBlob);
    const url = URL.createObjectURL(finalBlob);
    setCompressedUrl(url);
    setFinalDimensions({ w: finalW, h: finalH });
    setStatus(
      `Done. Final size: ${(finalBlob.size / 1024).toFixed(1)} KB, Resolution: ${finalW}×${finalH} (target: ${targetSize} ${targetUnit}).`
    );
    setWorking(false);
  };

  // ---------------- DOWNLOAD ----------------
  const downloadImage = () => {
    if (!compressedBlob) return;
    const a = document.createElement("a");
    a.href = compressedUrl;
    a.download = `photo-${Date.now()}.jpg`;
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  // ---------------- UI ----------------
  return (
    <div className="container">
      <h1>📷 Live Camera Capture & Resize</h1>
      <p className="subtitle">
        Capture from camera or pick a photo, optionally remove background, set a target size in KB/MB, then download.
      </p>

      <div className="card">
        <video ref={videoRef} playsInline muted></video>

        <label className="toggle-row">
          <input
            type="checkbox"
            checked={bgRemoval}
            onChange={(e) => setBgRemoval(e.target.checked)}
          />
          Remove Background after capture
        </label>

        <div className="row">
          {!streaming ? (
            <button onClick={startCamera}>Start Camera</button>
          ) : (
            <>
              <button onClick={capturePhoto} disabled={processingBg}>
                {processingBg ? "Processing..." : "Capture Photo"}
              </button>
              <button className="danger" onClick={stopCamera}>
                Stop Camera
              </button>
            </>
          )}
          <button
            className="secondary"
            onClick={() => fileInputRef.current?.click()}
            disabled={processingBg}
          >
            Select Photo from Device
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            className="hidden-input"
            onChange={handleFileSelect}
          />
        </div>
      </div>

      <canvas ref={canvasRef} style={{ display: "none" }}></canvas>

      {capturedDataUrl && (
        <div className="card">
          <span className="label">Captured / Selected Image</span>
          <img className="preview" src={capturedDataUrl} alt="captured" />

          <div className="row" style={{ alignItems: "center" }}>
            <div>
              <span className="label">Target size</span>
              <input
                type="number"
                min="1"
                value={targetSize}
                onChange={(e) => setTargetSize(e.target.value)}
              />
            </div>
            <div>
              <span className="label">Unit</span>
              <select
                value={targetUnit}
                onChange={(e) => setTargetUnit(e.target.value)}
              >
                <option value="KB">KB</option>
                <option value="MB">MB</option>
              </select>
            </div>
            <div style={{ alignSelf: "flex-end" }}>
              <button onClick={compressToTarget} disabled={working}>
                {working ? "Resizing..." : "Resize to Target"}
              </button>
            </div>
          </div>
        </div>
      )}

      {compressedUrl && (
        <div className="card">
          <span className="label">Resized Result</span>
          <img className="preview" src={compressedUrl} alt="resized" />
          {finalDimensions && (
            <p className="sizeInfo">
              Resolution: {finalDimensions.w} × {finalDimensions.h}px
            </p>
          )}
          <div className="row">
            <button onClick={downloadImage}>⬇ Download</button>
          </div>
        </div>
      )}

      {status && <p className="sizeInfo">{status}</p>}
    </div>
  );
}
