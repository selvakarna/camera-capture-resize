"use client";

import { useRef, useState, useCallback, useEffect } from "react";

export default function Home() {
  const videoRef = useRef(null);
  const canvasRef = useRef(null); // holds the currently captured/selected full-res image
  const fileInputRef = useRef(null);

  const [streaming, setStreaming] = useState(false);
  const [capturedDataUrl, setCapturedDataUrl] = useState(null);
  const [targetSize, setTargetSize] = useState(200);
  const [targetUnit, setTargetUnit] = useState("KB");
  const [compressedBlob, setCompressedBlob] = useState(null);
  const [compressedUrl, setCompressedUrl] = useState(null);
  const [status, setStatus] = useState("");
  const [working, setWorking] = useState(false);

  // Start camera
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
    return () => stopCamera(); // cleanup on unmount
  }, [stopCamera]);

  // Capture a frame from the live video into the canvas
  const capturePhoto = () => {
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
    setCapturedDataUrl(dataUrl);
    setCompressedBlob(null);
    setCompressedUrl(null);
    setStatus("Photo captured. Set a target size and click Resize.");
  };

  // Handle picking an existing image file from device
  const handleFileSelect = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      const img = new Image();
      img.onload = () => {
        const canvas = canvasRef.current;
        canvas.width = img.width;
        canvas.height = img.height;
        const ctx = canvas.getContext("2d");
        ctx.drawImage(img, 0, 0);
        setCapturedDataUrl(canvas.toDataURL("image/png"));
        setCompressedBlob(null);
        setCompressedUrl(null);
        setStatus("Image selected. Set a target size and click Resize.");
      };
      img.src = ev.target.result;
    };
    reader.readAsDataURL(file);
  };

  // Convert target size to bytes
  const getTargetBytes = () => {
    const n = Number(targetSize) || 0;
    return targetUnit === "MB" ? n * 1024 * 1024 : n * 1024;
  };

  // Binary-search quality to hit target byte size; shrink dimensions if needed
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

    // Load the full-res captured image into an Image object
    const img = new Image();
    img.src = capturedDataUrl;
    await new Promise((res) => (img.onload = res));

    let scale = 1;
    let finalBlob = null;

    // Try up to a few dimension-scale passes; each pass binary-searches quality
    for (let attempt = 0; attempt < 6; attempt++) {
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
        break; // hit target at this scale
      }

      // Even lowest quality too big at this size -> shrink dimensions and retry
      scale *= 0.75;
    }

    if (!finalBlob) {
      setStatus(
        "Could not reach target size even after shrinking. Try a larger target."
      );
      setWorking(false);
      return;
    }

    setCompressedBlob(finalBlob);
    const url = URL.createObjectURL(finalBlob);
    setCompressedUrl(url);
    setStatus(
      `Done. Final size: ${(finalBlob.size / 1024).toFixed(1)} KB (target: ${targetSize} ${targetUnit}).`
    );
    setWorking(false);
  };

  const downloadImage = () => {
    if (!compressedBlob) return;
    const a = document.createElement("a");
    a.href = compressedUrl;
    a.download = `photo-${Date.now()}.jpg`;
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  return (
    <div className="container">
      <h1>📷 Live Camera Capture & Resize</h1>
      <p className="subtitle">
        Capture from camera or pick a photo, set a target size in KB/MB, then download.
      </p>

      <div className="card">
        <video ref={videoRef} playsInline muted></video>
        <div className="row">
          {!streaming ? (
            <button onClick={startCamera}>Start Camera</button>
          ) : (
            <>
              <button onClick={capturePhoto}>Capture Photo</button>
              <button className="danger" onClick={stopCamera}>
                Stop Camera
              </button>
            </>
          )}
          <button
            className="secondary"
            onClick={() => fileInputRef.current?.click()}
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

      {/* Hidden working canvas used for capture */}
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
          <div className="row">
            <button onClick={downloadImage}>⬇ Download</button>
          </div>
        </div>
      )}

      {status && <p className="sizeInfo">{status}</p>}
    </div>
  );
}
