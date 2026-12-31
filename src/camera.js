// Keep MediaStream lifetime and the camera permission race out of the reader UI.
export function cameraFor(video) {
  let serial = 0,
    facing = 'environment'
  const closeMedia = (media) => media?.getTracks().forEach((track) => track.stop())

  function stop() {
    ++serial
    closeMedia(video.srcObject)
    video.pause()
    video.srcObject = null
    video.hidden = true
  }

  async function start(flip) {
    const request = ++serial
    if (flip) facing = facing === 'environment' ? 'user' : 'environment'
    try {
      const media = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: facing }, width: { ideal: 1920 } },
        audio: false
      })
      if (request !== serial) {
        closeMedia(media)
        return false
      }
      video.srcObject = media
      video.hidden = false
      await video.play()
      return request === serial
    } catch (error) {
      if (request !== serial) return false
      stop()
      throw error
    }
  }

  return { start, stop }
}
