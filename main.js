const socket = io();
const config = { iceServers: [{ urls: "stun:stun.l.google.com:19302" }] };
const peerConnections = {}; 
let localStream = null;
let currentRoomId = null;

// Tangkap pesan masuk secara global dari server Socket.IO
socket.on('receive-chat', ({ sender, message }) => {
    const chatBox = document.getElementById('chatBox');
    if (chatBox) {
        const div = document.createElement('div');
        const isHost = (sender === 'HOST' || sender === 'BROADCASTER');
        const color = isHost ? 'var(--neon-magenta)' : 'var(--neon-cyan)';
        
        div.style.marginBottom = "6px";
        div.innerHTML = `<span style="color: ${color}; font-weight: bold;">[${sender}]:</span> ${message}`;
        chatBox.appendChild(div);
        chatBox.scrollTop = chatBox.scrollHeight;
    }
});

export async function startBroadcast() {
    const localVideo = document.getElementById('localVideo');
    const tokenText = document.getElementById('tokenText');
    const copyTokenBtn = document.getElementById('copyTokenBtn');
    const viewerCount = document.getElementById('viewerCount');
    let activeViewers = 0;

    currentRoomId = Math.random().toString(36).substring(2, 10);
    if(tokenText) tokenText.innerText = currentRoomId;

    if(copyTokenBtn) {
        copyTokenBtn.onclick = () => { 
            navigator.clipboard.writeText(currentRoomId); 
            alert(`Token Room (${currentRoomId}) disalin!`); 
        };
    }

    socket.emit('join-room', currentRoomId);
    initGlobalChatListeners('HOST');

    try {
        localStream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
        localVideo.srcObject = localStream;
        localVideo.muted = true;
    } catch (err) {
        console.error("Gagal kamera:", err);
    }

    setupControlButtons();

    socket.on('viewer-joined', async ({ viewerId }) => {
        activeViewers++;
        if(viewerCount) viewerCount.innerText = activeViewers;

        const pc = new RTCPeerConnection(config);
        peerConnections[viewerId] = pc;

        if (localStream) {
            localStream.getTracks().forEach(track => pc.addTrack(track, localStream));
        }

        pc.onicecandidate = event => {
            if (event.candidate) {
                socket.emit('ice-candidate', { roomId: currentRoomId, candidate: event.candidate });
            }
        };

        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        socket.emit('offer', { target: viewerId, sdp: offer });
    });

    socket.on('answer', async ({ sdp, viewerId }) => {
        const pc = peerConnections[viewerId];
        if (pc) await pc.setRemoteDescription(new RTCSessionDescription(sdp));
    });

    socket.on('ice-candidate', ({ candidate, senderId }) => {
        if(peerConnections[senderId]) {
            peerConnections[senderId].addIceCandidate(new RTCIceCandidate(candidate));
        }
    });
}

function setupControlButtons() {
    const btnCam = document.getElementById('btnCam');
    const btnMic = document.getElementById('btnMic');
    const btnWebcam = document.getElementById('btnWebcam');
    const btnPause = document.getElementById('btnPause');
    const localVideo = document.getElementById('localVideo');

    if (btnCam) {
        btnCam.onclick = () => {
            if (!localStream) return;
            const videoTrack = localStream.getVideoTracks()[0];
            if (videoTrack) {
                videoTrack.enabled = !videoTrack.enabled;
                btnCam.style.background = videoTrack.enabled ? "rgba(0, 243, 255, 0.1)" : "rgba(255, 0, 85, 0.2)";
                btnCam.style.color = videoTrack.enabled ? "var(--neon-cyan)" : "var(--neon-magenta)";
            }
        };
    }

    if (btnMic) {
        btnMic.onclick = () => {
            if (!localStream) return;
            const audioTrack = localStream.getAudioTracks()[0];
            if (audioTrack) {
                audioTrack.enabled = !audioTrack.enabled;
                btnMic.style.background = audioTrack.enabled ? "rgba(0, 243, 255, 0.1)" : "rgba(255, 0, 85, 0.2)";
                btnMic.style.color = audioTrack.enabled ? "var(--neon-cyan)" : "var(--neon-magenta)";
            }
        };
    }

    if (btnWebcam) {
        btnWebcam.onclick = async () => {
            try {
                localStream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
                localVideo.srcObject = localStream;
                localVideo.removeAttribute('src');
                localVideo.load();
                updatePeerTracks();
                alert("Berhasil kembali ke Kamera!");
            } catch (err) {
                console.error("Gagal kembali ke webcam:", err);
            }
        };
    }

    if (btnPause) {
        btnPause.onclick = () => {
            if (localVideo.srcObject) {
                const videoTrack = localStream.getVideoTracks()[0];
                if (videoTrack) {
                    videoTrack.enabled = !videoTrack.enabled;
                    alert(videoTrack.enabled ? "Video dilanjutkan!" : "Video dipause!");
                }
            } else if (localVideo.src) {
                if (localVideo.paused) {
                    localVideo.play();
                    alert("Video diputar!");
                } else {
                    localVideo.pause();
                    alert("Video dipause!");
                }
            }
        };
    }
}

export function setupFileSource() {
    const videoFileInput = document.getElementById('videoFile');
    const localVideo = document.getElementById('localVideo');
    if (!videoFileInput) return;

    videoFileInput.addEventListener('change', async (event) => {
        const file = event.target.files[0];
        if (!file) return;

        const fileURL = URL.createObjectURL(file);
        localVideo.srcObject = null;
        localVideo.src = fileURL;
        localVideo.load();
        
        try {
            await localVideo.play();
        } catch (e) {
            console.error("Gagal memutar video:", e);
        }

        let stream = localVideo.captureStream ? localVideo.captureStream() : localVideo.mozCaptureStream();
        if (stream) {
            localStream = stream;
            updatePeerTracks();
        }
    });
}

function updatePeerTracks() {
    Object.values(peerConnections).forEach(pc => {
        const senders = pc.getSenders();
        localStream.getTracks().forEach(track => {
            const sender = senders.find(s => s.track && s.track.kind === track.kind);
            if (sender) {
                sender.replaceTrack(track);
            } else {
                pc.addTrack(track, localStream);
            }
        });
    });
}

export async function startView(roomId) {
    currentRoomId = roomId;
    let peerConnection;
    const remoteVideo = document.getElementById('remoteVideo');
    
    socket.emit('join-as-viewer', roomId);
    initGlobalChatListeners('VIEWER');

    socket.on('offer', async ({ sdp, broadcasterId }) => {
        peerConnection = new RTCPeerConnection(config);

        peerConnection.ontrack = event => {
            if (remoteVideo.srcObject !== event.streams[0]) {
                remoteVideo.srcObject = event.streams[0];
            }
        };

        peerConnection.onicecandidate = event => {
            if (event.candidate) {
                socket.emit('ice-candidate', { roomId, candidate: event.candidate });
            }
        };

        await peerConnection.setRemoteDescription(new RTCSessionDescription(sdp));
        const answer = await peerConnection.createAnswer();
        await peerConnection.setLocalDescription(answer);
        socket.emit('answer', { target: broadcasterId, sdp: answer });
    });

    socket.on('ice-candidate', ({ candidate, senderId }) => {
        if (peerConnection && senderId !== socket.id) {
            peerConnection.addIceCandidate(new RTCIceCandidate(candidate));
        }
    });
}

// Inisialisasi tombol kirim chat yang aman dari duplikasi event
function initGlobalChatListeners(role) {
    const sendChatBtn = document.getElementById('sendChatBtn');
    const chatInput = document.getElementById('chatInput');

    if (!sendChatBtn || !chatInput) return;

    // Bersihkan event listener lama dengan cloning tombol
    const newBtn = sendChatBtn.cloneNode(true);
    sendChatBtn.parentNode.replaceChild(newBtn, sendChatBtn);

    const executeSend = () => {
        const text = chatInput.value.trim();
        if (!text) return;

        if (!currentRoomId) {
            alert("Room belum terhubung! Masukkan Token dan klik CONNECT terlebih dahulu.");
            return;
        }

        const senderName = role === 'HOST' ? 'HOST' : `VIEWER`;
        
        // Kirim data ke server
        socket.emit('send-chat', {
            roomId: currentRoomId,
            sender: senderName,
            message: text
        });

        chatInput.value = '';
    };

    newBtn.addEventListener('click', (e) => {
        e.preventDefault();
        executeSend();
    });

    chatInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
            e.preventDefault();
            executeSend();
        }
    });
}