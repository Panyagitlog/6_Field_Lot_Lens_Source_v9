use std::{fs::File, io::{self, Read}, thread};

fn main() -> io::Result<()> {
    let mut input = String::new();
    io::stdin().read_to_string(&mut input)?;
    let paths: Vec<_> = input.split_terminator('\0').collect();
    let jobs: Vec<_> = paths.chunks_exact(2).collect();
    thread::scope(|scope| {
        let mut workers = Vec::new();
        for lane in 0..jobs.len().min(4) {
            let batch = jobs.iter().skip(lane).step_by(4);
            workers.push(scope.spawn(move || -> io::Result<()> {
                for pair in batch {
                    let mut source = File::open(pair[0])?;
                    let mut output = File::create_new(pair[1])?;
                    io::copy(&mut source, &mut output)?;
                }
                Ok(())
            }));
        }
        for worker in workers { worker.join().unwrap()?; }
        Ok(())
    })
}
