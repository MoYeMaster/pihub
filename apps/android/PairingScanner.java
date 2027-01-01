package io.pighub.console;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.hardware.Camera;
import android.graphics.Insets;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.Surface;
import android.view.SurfaceHolder;
import android.view.SurfaceView;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;
import com.google.zxing.qrcode.QRCodeReader;

/** Camera-only QR scanner: no network, no saved photographs and no persisted pairing credential. */
@SuppressWarnings("deprecation")
public final class PairingScanner extends Activity implements SurfaceHolder.Callback {
    private Camera camera;
    private SurfaceHolder holder;
    private TextView status;
    private boolean surfaceReady;
    private boolean resumed;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final QRCodeReader reader = new QRCodeReader();

    @Override public void onCreate(Bundle saved) {
        super.onCreate(saved);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE |
            WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
            root.setOnApplyWindowInsetsListener((view, window) -> {
                Insets edge = window.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
                view.setPadding(edge.left, edge.top, edge.right, edge.bottom);
                return WindowInsets.CONSUMED;
            });
        }
        status = new TextView(this);
        status.setText("扫描电脑端的 PigHub 配对二维码");
        status.setTextSize(18);
        int padding = Math.round(16 * getResources().getDisplayMetrics().density);
        status.setPadding(padding, padding, padding, padding);
        root.addView(status);
        SurfaceView preview = new SurfaceView(this);
        root.addView(preview, new LinearLayout.LayoutParams(-1, 0, 1));
        holder = preview.getHolder();
        holder.addCallback(this);
        Button cancel = new Button(this);
        cancel.setText("取消，手动输入");
        cancel.setOnClickListener(v -> finish());
        root.addView(cancel);
        setContentView(root);
        if (checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED)
            requestPermissions(new String[]{Manifest.permission.CAMERA}, 1);
    }

    @Override public void onRequestPermissionsResult(int request, String[] names, int[] grants) {
        super.onRequestPermissionsResult(request, names, grants);
        if (request != 1) return;
        if (grants.length == 0 || grants[0] != PackageManager.PERMISSION_GRANTED) {
            status.setText("没有相机权限。请返回手动输入连接地址。");
            return;
        }
        startCamera();
    }

    @Override protected void onResume() {
        super.onResume();
        resumed = true;
        startCamera();
    }

    @Override protected void onPause() {
        resumed = false;
        releaseCamera();
        super.onPause();
    }

    @Override public void surfaceCreated(SurfaceHolder surface) {
        surfaceReady = true;
        startCamera();
    }

    @Override public void surfaceChanged(SurfaceHolder surface, int format, int width, int height) {
        // Reopen at the new display rotation, including when the preview is resized.
        releaseCamera();
        startCamera();
    }

    @Override public void surfaceDestroyed(SurfaceHolder surface) {
        surfaceReady = false;
        releaseCamera();
    }

    private void startCamera() {
        if (!surfaceReady || !resumed || camera != null ||
            checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) return;
        try {
            int back = -1;
            Camera.CameraInfo info = new Camera.CameraInfo();
            for (int i = 0; i < Camera.getNumberOfCameras(); i++) {
                Camera.getCameraInfo(i, info);
                if (info.facing == Camera.CameraInfo.CAMERA_FACING_BACK) { back = i; break; }
            }
            if (back < 0) {
                status.setText("未检测到后置相机，请手动输入。");
                return;
            }
            camera = Camera.open(back);
            int rotation = getWindowManager().getDefaultDisplay().getRotation();
            int degrees = rotation == Surface.ROTATION_90 ? 90 : rotation == Surface.ROTATION_180 ? 180 :
                rotation == Surface.ROTATION_270 ? 270 : 0;
            camera.setDisplayOrientation((info.orientation - degrees + 360) % 360);
            Camera.Parameters params = camera.getParameters();
            if (params.getSupportedFocusModes().contains(Camera.Parameters.FOCUS_MODE_CONTINUOUS_PICTURE))
                params.setFocusMode(Camera.Parameters.FOCUS_MODE_CONTINUOUS_PICTURE);
            // Prefer a modest preview resolution to avoid repeated full sensor allocations.
            Camera.Size best = params.getPreviewSize();
            for (Camera.Size size : params.getSupportedPreviewSizes()) {
                if (size.width >= 640 && Math.abs(size.width - 960) < Math.abs(best.width - 960)) best = size;
            }
            params.setPreviewSize(best.width, best.height);
            params.setPreviewFormat(android.graphics.ImageFormat.NV21);
            camera.setParameters(params);
            camera.setPreviewDisplay(holder);
            camera.startPreview();
            nextFrame();
        } catch (Exception unavailable) {
            releaseCamera();
            status.setText("无法启用相机，请返回手动输入。");
        }
    }

    private void nextFrame() {
        if (camera != null) camera.setOneShotPreviewCallback((data, source) -> {
            if (camera != source || !resumed) return;
            Camera.Size size = source.getParameters().getPreviewSize();
            String found = PairingLink.decodeFrame(reader, data, size.width, size.height);
            if (found != null) {
                if (PairingLink.kind(found) != null) {
                    releaseCamera();
                    setResult(RESULT_OK, new Intent().putExtra("link", found));
                    finish();
                    return;
                }
                status.setText("不是有效的 PigHub HTTPS 配对二维码，请重试。");
            }
            handler.postDelayed(this::nextFrame, 160);
        });
    }

    private void releaseCamera() {
        handler.removeCallbacksAndMessages(null);
        Camera previous = camera;
        camera = null;
        if (previous == null) return;
        try {
            previous.setPreviewCallback(null);
            previous.stopPreview();
        } finally {
            previous.release();
        }
    }
}
