import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import CamerasZones from '../pages/CamerasZones';

// Mock AuthContext
let mockUserRole = 'OWNER';
vi.mock('../context/AuthContext', () => ({
  useAuth: () => ({
    user: { jobRole: mockUserRole, email: 'owner@restrovision.com' },
  }),
}));

// Mock API service
vi.mock('../services/api', () => ({
  api: {
    getCameras: vi.fn(),
    getZones: vi.fn(),
    getAiEvents: vi.fn(),
    overrideTableStatus: vi.fn(),
    seatParty: vi.fn(),
  },
}));

// Mock WebSocket service
vi.mock('../services/websocket', () => ({
  wsService: {
    subscribe: vi.fn(() => vi.fn()),
  },
}));

import { api } from '../services/api';
import { wsService } from '../services/websocket';

describe('CamerasZones Component', () => {
  const mockCameras = [
    { cameraId: 1, name: 'CAM-01: Main Dining Floor', targetFps: 24.0, edgeNodeId: 'edge-pune-01' },
    { cameraId: 2, name: 'CAM-02: Bar & Reception', targetFps: 24.0, edgeNodeId: 'edge-pune-01' },
  ];

  const mockZones = [
    { zoneId: 1, zoneName: 'T01 Area', xMin: 10, yMin: 10, xMax: 100, yMax: 100 },
    { zoneId: 2, zoneName: 'T02 Area', xMin: 120, yMin: 10, xMax: 200, yMax: 100 },
  ];

  const mockAiEvents = [
    {
      aiEventPk: 101,
      eventType: 'TABLE_STATE_CHANGED',
      processingStatus: 'APPLIED',
      tableId: 1,
      confidence: 0.984,
      eventUid: '01HC7R9V44A68B0011C54FE891',
    },
    {
      aiEventPk: 102,
      eventType: 'PERSON_DETECTED',
      processingStatus: 'APPLIED',
      tableId: 3,
      confidence: 0.942,
      eventUid: '01HC7R9P22B89A0022D43FE902',
    },
  ];

  let mockMediaStream;
  let mockGetTracks;

  beforeEach(() => {
    vi.clearAllMocks();
    mockUserRole = 'OWNER';

    api.getCameras.mockResolvedValue(mockCameras);
    api.getZones.mockResolvedValue(mockZones);
    api.getAiEvents.mockResolvedValue(mockAiEvents);
    api.overrideTableStatus.mockResolvedValue({ tableId: 1, status: 'OCCUPIED' });

    mockGetTracks = vi.fn(() => [{ stop: vi.fn() }]);
    mockMediaStream = {
      getTracks: mockGetTracks,
    };

    // Mock HTMLMediaElement play
    HTMLMediaElement.prototype.play = vi.fn().mockResolvedValue();

    // Mock navigator.mediaDevices
    Object.defineProperty(navigator, 'mediaDevices', {
      writable: true,
      value: {
        getUserMedia: vi.fn().mockResolvedValue(mockMediaStream),
      },
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('restricts camera access if user is not OWNER or MANAGER', () => {
    mockUserRole = 'WAITER';
    render(<CamerasZones />);

    expect(screen.getByText(/Camera Security Gate: Restricted Access/i)).toBeInTheDocument();
    expect(screen.getByText(/Your Role: WAITER/i)).toBeInTheDocument();
    expect(screen.queryByText(/Connect Device Camera/i)).not.toBeInTheDocument();
  });

  it('renders CCTV header and Vision Feeds Active badge for OWNER', async () => {
    render(<CamerasZones />);

    expect(screen.getByText(/CCTV Feeds & Edge Vision/i)).toBeInTheDocument();
    expect(screen.getByText(/Manager & Owner Access/i)).toBeInTheDocument();
    expect(screen.getByText(/Connect Device Camera/i)).toBeInTheDocument();
  });

  it('loads cameras, zones, and AI events on mount', async () => {
    render(<CamerasZones />);

    await waitFor(() => {
      expect(api.getCameras).toHaveBeenCalledTimes(1);
      expect(api.getZones).toHaveBeenCalledWith(1);
      expect(api.getAiEvents).toHaveBeenCalledTimes(1);
    });

    // Camera tabs rendered
    const cam1Buttons = screen.getAllByRole('button', { name: /CAM-01/i });
    expect(cam1Buttons.length).toBeGreaterThan(0);
    const cam2Buttons = screen.getAllByRole('button', { name: /CAM-02/i });
    expect(cam2Buttons.length).toBeGreaterThan(0);

    // Ingestion card details rendered
    expect(screen.getByText(/Edge Node Ingestion Gateway/i)).toBeInTheDocument();
    expect(screen.getByText(/HMAC-SHA256 Verified/i)).toBeInTheDocument();

    // Events rendered
    expect(screen.getByText(/01HC7R9V44A68B0011C54FE891/i)).toBeInTheDocument();
  });

  it('allows selecting Mobile Rear camera source before connecting', async () => {
    render(<CamerasZones />);

    const mobileBtn = screen.getByRole('button', { name: /Mobile Cam/i });
    fireEvent.click(mobileBtn);

    const connectBtn = screen.getByText(/Connect Device Camera/i);
    fireEvent.click(connectBtn);

    await waitFor(() => {
      expect(navigator.mediaDevices.getUserMedia).toHaveBeenCalledWith({
        video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: { ideal: 'environment' } },
        audio: false,
      });
      expect(screen.getByRole('button', { name: /CAM-LIVE/i })).toBeInTheDocument();
    });
  });

  it('activates live device webcam when clicking Connect Device Camera with default Webcam source', async () => {
    render(<CamerasZones />);

    const connectBtn = screen.getByText(/Connect Device Camera/i);
    fireEvent.click(connectBtn);

    await waitFor(() => {
      expect(navigator.mediaDevices.getUserMedia).toHaveBeenCalledWith({
        video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' },
        audio: false,
      });
      expect(screen.getByText(/Disconnect Camera/i)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /CAM-LIVE/i })).toBeInTheDocument();
    });

    // Disconnect webcam
    const disconnectBtn = screen.getByText(/Disconnect Camera/i);
    fireEvent.click(disconnectBtn);

    await waitFor(() => {
      expect(mockGetTracks).toHaveBeenCalled();
      expect(screen.getByText(/Connect Device Camera/i)).toBeInTheDocument();
    });
  });

  it('shows error banner when camera permission is denied', async () => {
    const permError = new Error('Permission denied');
    permError.name = 'NotAllowedError';
    navigator.mediaDevices.getUserMedia.mockRejectedValue(permError);

    render(<CamerasZones />);

    const connectBtn = screen.getByText(/Connect Device Camera/i);
    fireEvent.click(connectBtn);

    await waitFor(() => {
      expect(
        screen.getByText(/Camera permission was denied. Please allow camera access in your browser./i)
      ).toBeInTheDocument();
    });

    // Dismiss error banner
    const dismissBtn = screen.getByText(/Dismiss/i);
    fireEvent.click(dismissBtn);

    expect(
      screen.queryByText(/Camera permission was denied. Please allow camera access in your browser./i)
    ).not.toBeInTheDocument();
  });

  it('falls back gracefully to Virtual AI Camera stream when hardware device is not found (NotFoundError)', async () => {
    const notFoundError = new Error('Requested device not found');
    notFoundError.name = 'NotFoundError';
    navigator.mediaDevices.getUserMedia.mockRejectedValue(notFoundError);

    render(<CamerasZones />);

    const connectBtn = screen.getByText(/Connect Device Camera/i);
    fireEvent.click(connectBtn);

    await waitFor(() => {
      expect(
        screen.queryByText(/Camera permission was denied/i)
      ).not.toBeInTheDocument();
      expect(screen.getByText(/Disconnect Camera/i)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /CAM-LIVE/i })).toBeInTheDocument();
    });
  });

  it('falls back gracefully to Virtual AI Camera stream when camera source is locked/unreadable (NotReadableError)', async () => {
    const notReadableError = new Error('Could not start video source');
    notReadableError.name = 'NotReadableError';
    navigator.mediaDevices.getUserMedia.mockRejectedValue(notReadableError);
    navigator.mediaDevices.enumerateDevices = vi.fn().mockResolvedValue([
      { kind: 'videoinput', deviceId: 'cam-busy-1', label: 'Integrated Webcam' },
    ]);

    render(<CamerasZones />);

    const connectBtn = screen.getByText(/Connect Device Camera/i);
    fireEvent.click(connectBtn);

    await waitFor(() => {
      expect(
        screen.queryByText(/Could not start video source/i)
      ).not.toBeInTheDocument();
      expect(screen.getByText(/Disconnect Camera/i)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /CAM-LIVE/i })).toBeInTheDocument();
      expect(screen.getByText(/Virtual AI Camera stream started automatically/i)).toBeInTheDocument();
    });
  });

  it('retries alternate enumerated videoinput device when initial constraints fail before falling back', async () => {
    const firstErr = new Error('Could not start video source');
    firstErr.name = 'NotReadableError';

    navigator.mediaDevices.enumerateDevices = vi.fn().mockResolvedValue([
      { kind: 'videoinput', deviceId: 'busy-cam-0', label: 'Busy Virtual Cam' },
      { kind: 'videoinput', deviceId: 'working-cam-1', label: 'USB External Webcam' },
    ]);

    navigator.mediaDevices.getUserMedia = vi.fn(async (constraints) => {
      if (constraints?.video?.deviceId?.exact === 'working-cam-1') {
        return mockMediaStream;
      }
      throw firstErr;
    });

    render(<CamerasZones />);

    const connectBtn = screen.getByText(/Connect Device Camera/i);
    fireEvent.click(connectBtn);

    await waitFor(() => {
      expect(navigator.mediaDevices.enumerateDevices).toHaveBeenCalledTimes(1);
      expect(navigator.mediaDevices.getUserMedia).toHaveBeenCalledWith({
        video: { deviceId: { exact: 'working-cam-1' } },
        audio: false,
      });
      expect(screen.getByText(/Disconnect Camera/i)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /CAM-LIVE/i })).toBeInTheDocument();
    });
  });

  it('triggers AI detection of seated party and synchronizes table state to OCCUPIED', async () => {
    render(<CamerasZones />);

    const seatedBtn = screen.getByText(/AI Detect: Seated Patrons/i);
    fireEvent.click(seatedBtn);

    await waitFor(() => {
      expect(api.overrideTableStatus).toHaveBeenCalledWith(
        1,
        'OCCUPIED',
        expect.stringContaining('AI Vision')
      );
      expect(screen.getByText(/Table T01 confirmed OCCUPIED/i)).toBeInTheDocument();
    });
  });

  it('triggers AI detection of table vacated and updates table state to DIRTY', async () => {
    render(<CamerasZones />);

    const vacatedBtn = screen.getByText(/AI Detect: Table Vacated/i);
    fireEvent.click(vacatedBtn);

    await waitFor(() => {
      expect(api.overrideTableStatus).toHaveBeenCalledWith(
        1,
        'DIRTY',
        expect.stringContaining('AI Vision')
      );
      expect(screen.getByText(/Table T01 VACATED/i)).toBeInTheDocument();
    });
  });

  it('toggles continuous AI Auto-Pilot loop between enabled and paused', async () => {
    render(<CamerasZones />);

    const autoPilotBtn = screen.getByText(/ENABLED/i);
    expect(autoPilotBtn).toBeInTheDocument();

    fireEvent.click(autoPilotBtn);
    expect(screen.getByText(/PAUSED/i)).toBeInTheDocument();

    fireEvent.click(screen.getByText(/PAUSED/i));
    expect(screen.getByText(/ENABLED/i)).toBeInTheDocument();
  });

  it('renders multi-camera live AI vision preview section grouped by camera number', async () => {
    render(<CamerasZones />);

    expect(screen.getByText(/All Cameras Live AI Vision Multi-View/i)).toBeInTheDocument();
    expect(screen.getByText(/Channels Active/i)).toBeInTheDocument();

    // Verify channel preview cards
    expect(screen.getByText('CH-01 | 1080p RTSP')).toBeInTheDocument();
    expect(screen.getByText('CH-02 | 1080p RTSP')).toBeInTheDocument();
    expect(screen.getByText(/CH-LIVE \| WEBCAM/i)).toBeInTheDocument();

    // Focus CAM-02 button
    const focusCam2Btn = screen.getByRole('button', { name: /Focus CAM-02/i });
    expect(focusCam2Btn).toBeInTheDocument();

    fireEvent.click(focusCam2Btn);
    await waitFor(() => {
      expect(api.getZones).toHaveBeenCalledWith(2);
    });
  });

  it('starts real-time Computer Vision canvas analysis loop when device camera connects', async () => {
    render(<CamerasZones />);

    const connectBtn = screen.getByText(/Connect Device Camera/i);
    fireEvent.click(connectBtn);

    await waitFor(() => {
      expect(screen.getByText(/AI Vision Live: WEBCAM Feed Active/i)).toBeInTheDocument();
      expect(screen.getByText(/Optical Mesh: Active Frame Analysis/i)).toBeInTheDocument();
      expect(screen.getByText(/Live Optical CV Active/i)).toBeInTheDocument();
    });
  });

  it('renders standby view with start action when focusing standby device camera', async () => {
    render(<CamerasZones />);

    // Click focus device cam button in the preview matrix
    const focusDeviceCamBtn = screen.getByRole('button', { name: /Focus Device Cam/i });
    fireEvent.click(focusDeviceCamBtn);

    expect(screen.getByText(/Device Camera Sensor Standby/i)).toBeInTheDocument();
    const startFeedBtn = screen.getByRole('button', { name: /Start Live AI Camera Feed/i });
    expect(startFeedBtn).toBeInTheDocument();

    fireEvent.click(startFeedBtn);
    await waitFor(() => {
      expect(navigator.mediaDevices.getUserMedia).toHaveBeenCalled();
    });
  });

  it('connects to live CCTV stream first when Edge AI probe reports cctvAvailable', async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = vi.fn(async (url) => {
      if (String(url).includes('/ai/v1/cameras/probe')) {
        return {
          ok: true,
          json: async () => ({
            cctvAvailable: true,
            systemCamAvailable: false,
            sourceType: 'CCTV',
            streamUrl: '/ai/v1/cameras/stream?source=cctv',
          }),
        };
      }
      return { ok: false, json: async () => ({}) };
    });

    try {
      render(<CamerasZones />);
      fireEvent.click(screen.getByText(/Connect Device Camera/i));

      await waitFor(() => {
        expect(screen.getByText(/AI Vision Live: CCTV Feed Active/i)).toBeInTheDocument();
        expect(screen.getByText(/CCTV RTSP Feed connected/i)).toBeInTheDocument();
        expect(navigator.mediaDevices.getUserMedia).not.toHaveBeenCalled();
      });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('retries single physical camera by deviceId before falling back when initial constraint fails', async () => {
    const firstErr = new Error('Constraint failed');
    firstErr.name = 'OverconstrainedError';

    navigator.mediaDevices.enumerateDevices = vi.fn().mockResolvedValue([
      { kind: 'videoinput', deviceId: 'single-sys-cam', label: 'Integrated USB Camera' },
    ]);
    navigator.mediaDevices.getUserMedia = vi.fn(async (constraints) => {
      if (constraints?.video?.deviceId?.exact === 'single-sys-cam') {
        return mockMediaStream;
      }
      throw firstErr;
    });

    render(<CamerasZones />);
    fireEvent.click(screen.getByText(/Connect Device Camera/i));

    await waitFor(() => {
      expect(navigator.mediaDevices.getUserMedia).toHaveBeenCalledWith({
        video: { deviceId: { exact: 'single-sys-cam' } },
        audio: false,
      });
      expect(screen.getByText(/Disconnect Camera/i)).toBeInTheDocument();
    });
  });
});
