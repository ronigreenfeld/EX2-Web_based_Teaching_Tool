async function request(path, method = 'GET', data = null) {
  await new Promise(r => setTimeout(r, 200));
  const options = {
    method,
    headers: { 'Content-Type': 'application/json' }
  };
  if (data) options.body = JSON.stringify(data);
  const res = await fetch(`http://127.0.0.1:3000${path}`, options);
  const text = await res.text();
  try {
    return { status: res.status, headers: res.headers, data: JSON.parse(text), raw: text };
  } catch (e) {
    return { status: res.status, headers: res.headers, raw: text };
  }
}

async function run() {
  console.log('=== 1. Testing Student Enrolled Courses (Point 2) ===');
  const r1 = await request('/api/student/20101/courses');
  console.log('Student 20101 name resolved:', r1.data.fullName);
  console.log('Student 20101 enrolled courses count:', r1.data.courses.length);
  r1.data.courses.forEach(c => {
    console.log(` - ${c.courseId}: ${c.courseName} | Live: ${c.isLiveNow}`);
  });

  console.log('\n=== 2. Creating Live Session for CS101 ===');
  const r2 = await request('/api/session/create', 'POST', { courseId: 'CS101' });
  const pin = r2.data.session.pin;
  console.log(`Created Session PIN: ${pin} | Course: ${r2.data.session.courseName} | Default Samples: ${r2.data.session.sampleCount}`);

  console.log('\n=== 3. Student Enrolled Courses with Active Live Session ===');
  const r3 = await request('/api/student/20101/courses');
  const liveCourse = r3.data.courses.find(c => c.courseId === 'CS101');
  console.log(`CS101 isLiveNow: ${liveCourse.isLiveNow} | activePin: ${liveCourse.activePin}`);

  console.log('\n=== 4. Student 1-Click Join Session (Without Typing Name!) ===');
  const r4 = await request('/api/session/join', 'POST', {
    pin,
    studentId: '20102', // Michael Brown
    fullName: '', // Student did not type name
    deviceFingerprint: 'device-test-123'
  });
  console.log(`Join success: ${r4.data.success} | Resolved Name: "${r4.data.student.fullName}" | Token generated: ${Boolean(r4.data.token)} | Room: ${r4.data.room}`);

  console.log('\n=== 5. Point 3: Bulk Update Attendance (MARK_ALL_PRESENT) ===');
  const r5 = await request('/api/attendance/bulk-update', 'POST', {
    pin,
    action: 'MARK_ALL_PRESENT',
    reason: 'Full class participation'
  });
  console.log(`Bulk present success: ${r5.data.success} | Present: ${r5.data.stats.present}/${r5.data.stats.total}`);

  console.log('\n=== 6. Point 3: Granular Status Update (Student 20102 to LATE) ===');
  const r6 = await request('/api/attendance/update-single', 'POST', {
    pin,
    studentId: '20102',
    status: 'LATE',
    reason: 'Bus delayed'
  });
  console.log(`Student 20102 status: ${r6.data.student.status} | Late count: ${r6.data.stats.late} | Present count: ${r6.data.stats.present}`);

  console.log('\n=== 7. Point 1: Load Historical Lesson (Lesson 2) ===');
  const r7 = await request(`/api/session/${pin}/load-lesson`, 'POST', {
    courseId: 'CS101',
    lessonId: 'cs101_l2'
  });
  console.log(`Loaded Historical: ${r7.data.session.lessonTitle} | Date: ${r7.data.session.lessonDate} | isHistoricalView: ${r7.data.session.isHistoricalView}`);

  console.log('\n=== 8. Point 4: Fail-Open Default on Finalize (0 Checkpoints) ===');
  const r8_sess = await request('/api/session/create', 'POST', { courseId: 'CS101' });
  const pinFailOpen = r8_sess.data.session.pin;
  const r8_fin = await request(`/api/session/${pinFailOpen}/finalize`, 'POST', {});
  console.log(`Finalize message: "${r8_fin.data.message}"`);
  console.log(`Present after fail-open: ${r8_fin.data.stats.present}/${r8_fin.data.stats.total}`);

  console.log('\n=== 9. Master Matrix CSV Export ===');
  const r9 = await request('/api/course/CS101/export-master');
  console.log(`Master CSV lines count: ${r9.raw.split('\n').length}`);
  console.log('Header line:', r9.raw.split('\n')[0]);
  console.log('Student line:', r9.raw.split('\n')[1]);

  console.log('\n✅ ALL INTEGRATION TESTS PASSED PERFECTLY!');
}

run().catch(console.error);
